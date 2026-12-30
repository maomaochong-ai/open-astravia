import type { Message, UserMessage } from "@astravia/ai";
import type { ConversationDocument, ConversationDocumentEntry } from "./document.js";
import { ConversationDocumentBuilder } from "./document-state.js";
import type { ConversationMessageRecord } from "./message-contract.js";

export type ConversationDocumentCommand =
	| { readonly type: "active_leaf.set"; readonly entryId: string | null }
	| { readonly type: "branch.select"; readonly entryId: string }
	| { readonly type: "message.delete"; readonly entryId: string }
	| { readonly type: "user_turn.replace"; readonly entryId: string }
	| { readonly type: "message.append"; readonly record: ConversationMessageRecord }
	| {
			readonly type: "branch_summary.append";
			readonly entryId: string;
			readonly parentId: string | null;
			readonly summary: string;
			readonly details?: unknown;
			readonly fromHook?: boolean;
			readonly timestamp: string;
	  }
	| {
			readonly type: "custom.append";
			readonly entryId: string;
			readonly customType: string;
			readonly data?: unknown;
			readonly timestamp: string;
	  }
	| { readonly type: "session.name.set"; readonly name: string }
	| {
			readonly type: "entry.label.set";
			readonly entryId: string;
			readonly targetId: string;
			readonly label?: string;
			readonly timestamp: string;
	  };

export interface ConversationDocumentCommandResult {
	readonly document: ConversationDocument;
	readonly changed: boolean;
	readonly leafId: string | null;
}

export interface ConversationDocumentForkResult {
	readonly sessionId: string;
	readonly path: string;
	readonly text: string;
}

export interface ConversationDocumentStore {
	readDocument(sessionId: string): Promise<ConversationDocument>;
	execute(
		sessionId: string,
		/** `null` is reserved for append-only metadata commands that apply to the latest revision. */
		expectedRevision: number | null,
		command: ConversationDocumentCommand,
	): Promise<ConversationDocumentCommandResult>;
	fork(sessionId: string, entryId: string): Promise<ConversationDocumentForkResult>;
}

export function applyConversationDocumentCommand(
	document: ConversationDocument,
	command: ConversationDocumentCommand,
	revision = document.revision + 1,
): ConversationDocumentCommandResult {
	if (revision !== document.revision + 1) {
		throw new Error(`Conversation document revision ${revision} does not follow ${document.revision}`);
	}
	const builder = new ConversationDocumentBuilder(document);
	const outcome = builder.applyCommand(command, revision);
	if (!outcome.changed) return { document, changed: false, leafId: document.activeLeafId };
	return { document: builder.build(), changed: true, leafId: outcome.leafId };
}

export function conversationDocumentEntry(document: ConversationDocument, entryId: string): ConversationDocumentEntry {
	const entry = document.entries.find((candidate) => candidate.id === entryId);
	if (!entry) throw new Error(`Entry ${entryId} not found`);
	return entry;
}

export function extractConversationEntryText(entry: ConversationDocumentEntry): string {
	if (entry.type === "message") {
		if (!isRecord(entry.message) || entry.message.role !== "user") return "";
		return extractText(entry.message.content);
	}
	return entry.type === "custom_message" ? extractText(entry.content) : "";
}

export function resolveConversationUserTurnTip(document: ConversationDocument, entryId: string): string {
	const entry = conversationDocumentEntry(document, entryId);
	if (entry.type !== "message" || !isRecord(entry.message) || entry.message.role !== "user") {
		throw new Error(`Entry ${entryId} is not a user message`);
	}
	let tipId = entryId;
	for (;;) {
		const children = childrenOf(document.entries, tipId)
			.filter((candidate) => candidate.type !== "label")
			.filter((candidate) => !isNextUserTurnBoundary(document.entries, candidate))
			.sort(byTimestamp);
		if (children.length === 0) return tipId;
		tipId = children[children.length - 1]?.id ?? tipId;
	}
}

function isNextUserTurnBoundary(
	entries: readonly ConversationDocumentEntry[],
	candidate: ConversationDocumentEntry,
): boolean {
	if (candidate.type === "message" && isRecord(candidate.message) && candidate.message.role === "user") {
		return true;
	}
	// Pre-prompt context entries (attachments, resource refs, sibling projects, browser captures)
	// are appended right before the next user message and belong to that next turn, not this one.
	if (candidate.type === "custom_message") {
		return leadsDirectlyToUserMessage(entries, candidate.id);
	}
	return false;
}

function leadsDirectlyToUserMessage(
	entries: readonly ConversationDocumentEntry[],
	entryId: string,
	visited = new Set<string>(),
): boolean {
	if (visited.has(entryId)) return false;
	visited.add(entryId);
	const children = childrenOf(entries, entryId).filter((candidate) => candidate.type !== "label");
	if (children.length === 0) return false;
	return children.every((child) => {
		if (child.type === "message" && isRecord(child.message) && child.message.role === "user") {
			return true;
		}
		if (child.type === "custom_message") {
			return leadsDirectlyToUserMessage(entries, child.id, visited);
		}
		return false;
	});
}

export function selectConversationDocumentMessages(document: ConversationDocument): readonly Message[] {
	return selectBranch(document.entries, document.activeLeafId).flatMap((entry) => {
		const message = conversationDocumentMessage(entry);
		return message ? [message] : [];
	});
}

export function conversationDocumentMessage(entry: ConversationDocumentEntry): Message | undefined {
	return entry.type === "message" && isMessage(entry.message) ? entry.message : undefined;
}

/** 选择活动分支上提供给模型的标准消息与显式可见上下文。 */
export function selectConversationDocumentModelMessages(document: ConversationDocument): readonly Message[] {
	const branch = selectBranch(document.entries, document.activeLeafId);
	let compactionIndex = -1;
	for (let index = branch.length - 1; index >= 0; index -= 1) {
		const entry = branch[index];
		if (entry?.type === "compaction" && entry.summaryMessage !== undefined) {
			compactionIndex = index;
			break;
		}
	}
	if (compactionIndex < 0) return branch.flatMap(projectModelMessages);

	const compaction = branch[compactionIndex];
	if (compaction.type !== "compaction" || !compaction.summaryMessage) return branch.flatMap(projectModelMessages);
	const firstKeptIndex = branch.findIndex((entry) => entry.id === compaction.firstKeptEntryId);
	if (firstKeptIndex < 0)
		throw new Error(`Compaction first kept entry does not exist: ${compaction.firstKeptEntryId}`);
	if (firstKeptIndex > compactionIndex) {
		return [compaction.summaryMessage, ...branch.slice(firstKeptIndex).flatMap(projectModelMessages)];
	}
	return [
		compaction.summaryMessage,
		...branch.slice(firstKeptIndex, compactionIndex).flatMap(projectModelMessages),
		...branch.slice(compactionIndex + 1).flatMap(projectModelMessages),
	];
}

export function selectConversationDocumentEntries(
	document: ConversationDocument,
	leafId: string | null = document.activeLeafId,
): readonly ConversationDocumentEntry[] {
	return selectBranch(document.entries, leafId);
}

function selectBranch(
	entries: readonly ConversationDocumentEntry[],
	leafId: string | null,
): ConversationDocumentEntry[] {
	const byId = new Map(entries.map((entry) => [entry.id, entry]));
	const branch: ConversationDocumentEntry[] = [];
	let current = leafId ? byId.get(leafId) : undefined;
	while (current) {
		branch.unshift(current);
		current = current.parentId ? byId.get(current.parentId) : undefined;
	}
	return branch;
}

function childrenOf(entries: readonly ConversationDocumentEntry[], parentId: string): ConversationDocumentEntry[] {
	return entries.filter((entry) => entry.parentId === parentId);
}

function byTimestamp(left: ConversationDocumentEntry, right: ConversationDocumentEntry): number {
	return new Date(left.timestamp).getTime() - new Date(right.timestamp).getTime();
}

function extractText(value: unknown): string {
	if (typeof value === "string") return value;
	if (!Array.isArray(value)) return "";
	return value
		.filter((item): item is { readonly type: "text"; readonly text: string } => {
			return isRecord(item) && item.type === "text" && typeof item.text === "string";
		})
		.map((item) => item.text)
		.join("");
}

export function conversationDocumentModelMessage(entry: ConversationDocumentEntry): Message | undefined {
	if (entry.type === "message" && isMessage(entry.message)) return entry.message;
	if (entry.type !== "custom_message" || entry.modelVisible !== true || !isUserMessageContent(entry.content)) {
		return undefined;
	}
	return {
		role: "user",
		content: entry.content,
		timestamp: new Date(entry.timestamp).getTime(),
	} satisfies UserMessage;
}

function projectModelMessages(entry: ConversationDocumentEntry): readonly Message[] {
	const message = conversationDocumentModelMessage(entry);
	return message ? [message] : [];
}

function isMessage(value: unknown): value is Message {
	if (!isRecord(value)) return false;
	return value.role === "user" || value.role === "assistant" || value.role === "toolResult";
}

function isUserMessageContent(value: unknown): value is UserMessage["content"] {
	if (typeof value === "string") return true;
	if (!Array.isArray(value)) return false;
	return value.every((item) => {
		if (!isRecord(item) || typeof item.type !== "string") return false;
		if (item.type === "text") return typeof item.text === "string";
		return item.type === "image" && typeof item.data === "string" && typeof item.mimeType === "string";
	});
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
