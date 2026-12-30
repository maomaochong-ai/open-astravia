import type { ContextCompactionRecord, StoredSessionEvent } from "../kernel/contracts.js";
import type { ConversationDocumentCommand } from "./commands.js";
import type {
	ConversationDocument,
	ConversationDocumentEntry,
	ConversationDocumentEntryReference,
	ConversationDocumentIdentity,
} from "./document.js";
import type { ConversationMessageRecord } from "./message-contract.js";

export type ConversationDocumentEntryPersistence = "none" | "reference" | "implicit";

/**
 * 事件到文档节点的唯一事实源。投影、持久化与文件校验都必须走这里，
 * 否则三侧对"什么是文档节点"的判断会再次分叉。
 */
export function conversationDocumentEntryPersistence(event: StoredSessionEvent): ConversationDocumentEntryPersistence {
	if (event.type === "turn.failed") return "implicit";
	if (
		event.type === "message.appended" ||
		event.type === "context.appended" ||
		event.type === "context.recorded" ||
		isPersistentCompactionEvent(event)
	) {
		return "reference";
	}
	return "none";
}

/** 会在 Document 中产生节点的事件；判定委托给上面的唯一事实源。 */
export type ConversationDocumentEntryEvent =
	| Extract<StoredSessionEvent, { readonly type: "message.appended" | "context.appended" | "context.recorded" }>
	| Extract<StoredSessionEvent, { readonly type: "turn.failed" }>
	| PersistentCompactionEvent;

export function isConversationDocumentEntryEvent(event: StoredSessionEvent): event is ConversationDocumentEntryEvent {
	return conversationDocumentEntryPersistence(event) !== "none";
}

export function nativeConversationEntryId(sequence: number): string {
	return `event-${sequence}`;
}

export interface ConversationDocumentCommandOutcome {
	readonly changed: boolean;
	readonly leafId: string | null;
}

export interface ConversationEntriesAppendLineage {
	readonly parent: readonly ConversationDocumentEntry[];
	readonly start: number;
}

const appendLineages = new WeakMap<readonly ConversationDocumentEntry[], ConversationEntriesAppendLineage>();

/** 返回构建器产生的追加数组与来源数组的关系；数组被重写时不记录谱系。 */
export function conversationEntriesAppendLineage(
	entries: readonly ConversationDocumentEntry[],
): ConversationEntriesAppendLineage | undefined {
	return appendLineages.get(entries);
}

/**
 * 若文档仅是在 previousEntries 末尾追加，返回从 previousActiveLeafId 延伸出的新增分支条目
 * （按时间顺序）；否则返回 undefined，调用方需回退到全量分支投影。
 */
export function conversationDocumentAppendedBranchEntries(
	document: ConversationDocument,
	previousEntries: readonly ConversationDocumentEntry[],
	previousActiveLeafId: string | null,
): ConversationDocumentEntry[] | undefined {
	const lineage = appendLineages.get(document.entries);
	if (!lineage || lineage.parent !== previousEntries || lineage.start !== previousEntries.length) return undefined;
	if (document.entries.length === lineage.start) {
		return document.activeLeafId === previousActiveLeafId ? [] : undefined;
	}
	const appendedById = new Map<string, ConversationDocumentEntry>();
	for (let index = lineage.start; index < document.entries.length; index += 1) {
		const entry = document.entries[index];
		if (entry) appendedById.set(entry.id, entry);
	}
	const branch: ConversationDocumentEntry[] = [];
	const visited = new Set<string>();
	let cursor = document.activeLeafId;
	while (cursor) {
		const entry = appendedById.get(cursor);
		if (!entry) break;
		if (visited.has(cursor)) return undefined;
		visited.add(cursor);
		branch.push(entry);
		cursor = entry.parentId;
	}
	if (cursor !== previousActiveLeafId) return undefined;
	branch.reverse();
	return branch;
}

/**
 * 可原地折叠的 Conversation Document。
 *
 * 单条导出的 `applyStoredEventToConversationDocument` / `applyConversationDocumentCommand`
 * 每次都会复制 entries 并线性查重；长会话回放有上万条记录时这是平方级成本。
 * 批量折叠共用同一个 builder，entry 索引与数组只维护一份，语义仍只在本文件实现一次。
 */
export class ConversationDocumentBuilder {
	private readonly identity: ConversationDocumentIdentity;
	private journalVersion: number;
	private revision: number;
	private entries: ConversationDocumentEntry[];
	private activeLeafId: string | null;
	private name: string | undefined;
	private hasName: boolean;
	private readonly entryById = new Map<string, ConversationDocumentEntry>();

	constructor(document: ConversationDocument) {
		this.identity = document.identity;
		this.journalVersion = document.journalVersion;
		this.revision = document.revision;
		this.entries = [...document.entries];
		this.activeLeafId = document.activeLeafId;
		this.name = document.name;
		this.hasName = "name" in document;
		appendLineages.set(this.entries, { parent: document.entries, start: document.entries.length });
		for (const entry of this.entries) this.entryById.set(entry.id, entry);
	}

	applyStoredEvent(
		event: StoredSessionEvent,
		sequence: number,
		reference?: ConversationDocumentEntryReference,
	): string | undefined {
		if (event.sessionId !== this.identity.sessionId) {
			throw new Error(`Conversation document ${this.identity.sessionId} cannot apply event for ${event.sessionId}`);
		}
		if (sequence !== this.journalVersion + 1) {
			throw new Error(`Conversation document journal sequence ${sequence} does not follow ${this.journalVersion}`);
		}
		if (!isConversationDocumentEntryEvent(event)) {
			this.journalVersion = sequence;
			return undefined;
		}

		const entryReference =
			reference ??
			({
				id: nativeConversationEntryId(sequence),
				parentId: this.activeLeafId,
				timestamp: new Date(event.timestamp).toISOString(),
			} satisfies ConversationDocumentEntryReference);
		if (this.entryById.has(entryReference.id)) {
			throw new Error(`Conversation document entry already exists: ${entryReference.id}`);
		}
		if (entryReference.parentId && !this.entryById.has(entryReference.parentId)) {
			throw new Error(`Conversation document parent does not exist: ${entryReference.parentId}`);
		}
		if (isPersistentCompactionEvent(event)) {
			if (!this.activeBranchIds().has(event.record.firstKeptEntryId)) {
				throw new Error(
					`Compaction first kept entry is not on the active branch: ${event.record.firstKeptEntryId}`,
				);
			}
			this.appendEntry({
				type: "compaction",
				...entryReference,
				summary: event.record.summary,
				summaryMessage: event.record.summaryMessage,
				firstKeptEntryId: event.record.firstKeptEntryId,
				tokensBefore: event.record.tokensBefore,
				details: event.record.details,
				fromHook: event.record.fromHook,
				reason: event.record.reason,
				...(event.turnId === undefined ? {} : { turnId: event.turnId }),
			});
			this.journalVersion = sequence;
			this.revision += 1;
			this.activeLeafId = entryReference.id;
			return entryReference.id;
		}
		if (event.type === "turn.failed") {
			this.appendEntry({
				type: "custom",
				...entryReference,
				customType: "turn_failed",
				data: { turnId: event.turnId, error: event.error },
			});
			this.journalVersion = sequence;
			// turn.failed records written before this projection existed were not part
			// of document revision accounting. Keep that invariant so later persisted
			// document commands retain their historical revision numbers.
			this.activeLeafId = entryReference.id;
			return entryReference.id;
		}
		const entry: ConversationDocumentEntry =
			event.type === "message.appended"
				? {
						type: "message",
						...entryReference,
						turnId: event.turnId,
						...(event.messageId ? { messageId: event.messageId } : {}),
						message: event.message,
						...(event.origin ? { origin: event.origin } : {}),
					}
				: {
						type: "custom_message",
						...entryReference,
						customType: event.record.type,
						content: event.record.content,
						details: event.record.metadata,
						display: event.record.display ?? false,
						modelVisible: event.record.modelVisible,
					};
		this.appendEntry(entry);
		this.journalVersion = sequence;
		this.revision += 1;
		this.activeLeafId = entryReference.id;
		return entryReference.id;
	}

	applyCommand(command: ConversationDocumentCommand, revision: number): ConversationDocumentCommandOutcome {
		if (revision !== this.revision + 1) {
			throw new Error(`Conversation document revision ${revision} does not follow ${this.revision}`);
		}
		switch (command.type) {
			case "active_leaf.set":
				return this.setActiveLeaf(command.entryId, revision);
			case "branch.select":
				return this.setActiveLeaf(this.resolveSubtreeTip(command.entryId), revision);
			case "message.delete":
				return this.deleteMessage(command.entryId, revision);
			case "user_turn.replace":
				return this.replaceLastUserTurn(command.entryId, revision);
			case "message.append":
				return this.appendMessageEntry(command.record, revision);
			case "branch_summary.append":
				return this.appendBranchSummaryEntry(command, revision);
			case "custom.append":
				return this.appendCustomEntry(command, revision);
			case "session.name.set":
				this.name = command.name.trim();
				this.hasName = true;
				this.revision = revision;
				return { changed: true, leafId: this.activeLeafId };
			case "entry.label.set":
				return this.appendLabelEntry(command, revision);
		}
	}

	build(): ConversationDocument {
		return {
			identity: this.identity,
			journalVersion: this.journalVersion,
			revision: this.revision,
			entries: this.entries,
			activeLeafId: this.activeLeafId,
			...(this.hasName ? { name: this.name } : {}),
		};
	}

	private appendEntry(entry: ConversationDocumentEntry): void {
		this.entries.push(entry);
		this.entryById.set(entry.id, entry);
	}

	private setActiveLeaf(entryId: string | null, revision: number): ConversationDocumentCommandOutcome {
		if (entryId && !this.entryById.has(entryId)) {
			throw new Error(`Entry ${entryId} not found`);
		}
		if (this.activeLeafId === entryId) return { changed: false, leafId: this.activeLeafId };
		this.activeLeafId = entryId;
		this.revision = revision;
		return { changed: true, leafId: this.activeLeafId };
	}

	private appendMessageEntry(record: ConversationMessageRecord, revision: number): ConversationDocumentCommandOutcome {
		const entry: ConversationDocumentEntry =
			record.kind === "user"
				? {
						type: "message",
						kind: "user",
						id: record.id,
						parentId: this.activeLeafId,
						timestamp: new Date(record.timestamp).toISOString(),
						turnId: record.turnId,
						author: record.author,
						message: record.message,
						...(record.attachments?.length ? { attachments: [...record.attachments] } : {}),
					}
				: {
						type: "message",
						kind: "agent",
						id: record.id,
						parentId: this.activeLeafId,
						timestamp: new Date(record.timestamp).toISOString(),
						turnId: record.turnId,
						author: record.author,
						message: record.message,
					};
		const existing = this.entryById.get(record.id);
		if (existing) {
			if (sameAttributedMessage(existing, entry)) return { changed: false, leafId: this.activeLeafId };
			throw new Error(`Conversation document entry already exists: ${record.id}`);
		}
		this.appendEntry(entry);
		this.revision = revision;
		this.activeLeafId = record.id;
		return { changed: true, leafId: this.activeLeafId };
	}

	private appendCustomEntry(
		command: Extract<ConversationDocumentCommand, { readonly type: "custom.append" }>,
		revision: number,
	): ConversationDocumentCommandOutcome {
		if (this.entryById.has(command.entryId)) {
			throw new Error(`Conversation document entry already exists: ${command.entryId}`);
		}
		this.appendEntry({
			type: "custom",
			id: command.entryId,
			parentId: this.activeLeafId,
			timestamp: command.timestamp,
			customType: command.customType,
			data: command.data,
		});
		this.revision = revision;
		this.activeLeafId = command.entryId;
		return { changed: true, leafId: this.activeLeafId };
	}

	private appendBranchSummaryEntry(
		command: Extract<ConversationDocumentCommand, { readonly type: "branch_summary.append" }>,
		revision: number,
	): ConversationDocumentCommandOutcome {
		if (this.entryById.has(command.entryId)) {
			throw new Error(`Conversation document entry already exists: ${command.entryId}`);
		}
		if (command.parentId && !this.entryById.has(command.parentId)) {
			throw new Error(`Entry ${command.parentId} not found`);
		}
		this.appendEntry({
			type: "branch_summary",
			id: command.entryId,
			parentId: command.parentId,
			timestamp: command.timestamp,
			fromId: command.parentId ?? "root",
			summary: command.summary,
			details: command.details,
			fromHook: command.fromHook,
		});
		this.revision = revision;
		this.activeLeafId = command.entryId;
		return { changed: true, leafId: this.activeLeafId };
	}

	private appendLabelEntry(
		command: Extract<ConversationDocumentCommand, { readonly type: "entry.label.set" }>,
		revision: number,
	): ConversationDocumentCommandOutcome {
		if (this.entryById.has(command.entryId)) {
			throw new Error(`Conversation document entry already exists: ${command.entryId}`);
		}
		if (!this.entryById.has(command.targetId)) {
			throw new Error(`Entry ${command.targetId} not found`);
		}
		this.appendEntry({
			type: "label",
			id: command.entryId,
			parentId: this.activeLeafId,
			timestamp: command.timestamp,
			targetId: command.targetId,
			label: command.label,
		});
		this.revision = revision;
		this.activeLeafId = command.entryId;
		return { changed: true, leafId: this.activeLeafId };
	}

	private deleteMessage(entryId: string, revision: number): ConversationDocumentCommandOutcome {
		const entry = this.entryById.get(entryId);
		if (!entry) throw new Error(`Entry ${entryId} not found`);
		if (entry.type !== "message") throw new Error(`Entry ${entryId} is not a message`);
		const removedIds = new Set<string>([entryId]);
		for (const candidate of this.entries) {
			if (candidate.type === "label" && candidate.targetId === entryId) removedIds.add(candidate.id);
		}
		this.rewriteAfterRemoval(removedIds, revision);
		return { changed: true, leafId: this.activeLeafId };
	}

	private replaceLastUserTurn(entryId: string, revision: number): ConversationDocumentCommandOutcome {
		const entry = this.entryById.get(entryId);
		if (!entry) throw new Error(`Entry ${entryId} not found`);
		if (entry.type !== "message" || !isRecord(entry.message) || entry.message.role !== "user") {
			throw new Error(`Entry ${entryId} is not a user message`);
		}
		const branch = this.selectBranch(this.activeLeafId);
		let lastUser: ConversationDocumentEntry | undefined;
		for (let index = branch.length - 1; index >= 0; index -= 1) {
			const candidate = branch[index];
			if (candidate?.type === "message" && isRecord(candidate.message) && candidate.message.role === "user") {
				lastUser = candidate;
				break;
			}
		}
		if (lastUser?.id !== entryId) {
			throw new Error(`Entry ${entryId} is not the last user message on the active branch`);
		}

		const childrenByParent = new Map<string, string[]>();
		for (const candidate of this.entries) {
			if (!candidate.parentId) continue;
			const children = childrenByParent.get(candidate.parentId) ?? [];
			children.push(candidate.id);
			childrenByParent.set(candidate.parentId, children);
		}
		const removedIds = new Set<string>();
		const stack = [entryId];
		while (stack.length > 0) {
			const current = stack.pop();
			if (!current || removedIds.has(current)) continue;
			removedIds.add(current);
			stack.push(...(childrenByParent.get(current) ?? []));
		}
		for (const candidate of this.entries) {
			if (candidate.type === "label" && removedIds.has(candidate.targetId)) removedIds.add(candidate.id);
		}
		this.rewriteAfterRemoval(removedIds, revision);
		this.activeLeafId = entry.parentId && this.entryById.has(entry.parentId) ? entry.parentId : null;
		return { changed: true, leafId: this.activeLeafId };
	}

	private rewriteAfterRemoval(removedIds: ReadonlySet<string>, revision: number): void {
		const resolveParent = (parentId: string | null): string | null => {
			let current = parentId;
			while (current && removedIds.has(current)) current = this.entryById.get(current)?.parentId ?? null;
			return current;
		};
		const firstKeptReplacements = new Map<string, string>();
		for (const candidate of this.entries) {
			if (candidate.type !== "compaction" || !removedIds.has(candidate.firstKeptEntryId)) continue;
			const path = this.selectBranch(candidate.id);
			const removedIndex = path.findIndex((entry) => removedIds.has(entry.id));
			const replacement = path.slice(removedIndex + 1).find((entry) => !removedIds.has(entry.id));
			firstKeptReplacements.set(candidate.id, replacement?.id ?? candidate.id);
		}
		const entries = this.entries
			.filter((entry) => !removedIds.has(entry.id))
			.map((entry): ConversationDocumentEntry => {
				const parentId = resolveParent(entry.parentId);
				let next = parentId === entry.parentId ? entry : ({ ...entry, parentId } as ConversationDocumentEntry);
				if (next.type === "branch_summary" && removedIds.has(next.fromId)) {
					next = { ...next, fromId: resolveParent(next.fromId) ?? "root" };
				}
				const firstKeptEntryId = firstKeptReplacements.get(next.id);
				if (next.type === "compaction" && firstKeptEntryId) {
					next = { ...next, firstKeptEntryId };
				}
				return next;
			});
		this.entries = entries;
		this.entryById.clear();
		for (const entry of entries) this.entryById.set(entry.id, entry);
		this.activeLeafId =
			this.activeLeafId && !removedIds.has(this.activeLeafId) ? this.activeLeafId : resolveParent(this.activeLeafId);
		this.revision = revision;
	}

	private resolveSubtreeTip(entryId: string): string {
		if (!this.entryById.has(entryId)) throw new Error(`Entry ${entryId} not found`);
		let tipId = entryId;
		for (;;) {
			const children = this.entries
				.filter((entry) => entry.parentId === tipId)
				.filter((entry) => entry.type !== "label")
				.sort(byTimestamp);
			if (children.length === 0) return tipId;
			tipId = children[children.length - 1]?.id ?? tipId;
		}
	}

	private selectBranch(leafId: string | null): ConversationDocumentEntry[] {
		const branch: ConversationDocumentEntry[] = [];
		let current = leafId ? this.entryById.get(leafId) : undefined;
		while (current) {
			branch.unshift(current);
			current = current.parentId ? this.entryById.get(current.parentId) : undefined;
		}
		return branch;
	}

	private activeBranchIds(): Set<string> {
		const ids = new Set<string>();
		let current = this.activeLeafId ? this.entryById.get(this.activeLeafId) : undefined;
		while (current) {
			ids.add(current.id);
			current = current.parentId ? this.entryById.get(current.parentId) : undefined;
		}
		return ids;
	}
}

type PersistentCompactionEvent = Extract<StoredSessionEvent, { readonly type: "context.compacted" }> & {
	readonly record: ContextCompactionRecord;
};

function isPersistentCompactionEvent(event: StoredSessionEvent): event is PersistentCompactionEvent {
	return event.type === "context.compacted" && "firstKeptEntryId" in event.record;
}

function sameAttributedMessage(left: ConversationDocumentEntry, right: ConversationDocumentEntry): boolean {
	if (left.type !== "message" || right.type !== "message" || left.kind === undefined || right.kind === undefined) {
		return false;
	}
	return (
		left.kind === right.kind &&
		left.turnId === right.turnId &&
		JSON.stringify(left.author) === JSON.stringify(right.author) &&
		JSON.stringify(left.message) === JSON.stringify(right.message) &&
		JSON.stringify(left.kind === "user" ? left.attachments : undefined) ===
			JSON.stringify(right.kind === "user" ? right.attachments : undefined)
	);
}

function byTimestamp(left: ConversationDocumentEntry, right: ConversationDocumentEntry): number {
	return new Date(left.timestamp).getTime() - new Date(right.timestamp).getTime();
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
