import type { Stats } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { getAstraviaHomePath } from "@astravia/action-rpc";
import type { TeamSessionWorkspaceKind } from "@astravia/agent-team";
import { atomicWriteJSONAsync } from "@astravia/toolkit/atomic-write";

export const CONVERSATION_OWNERSHIP_CATALOG_PATH = resolve(getAstraviaHomePath(), "conversation-ownership.v1.json");
const CATALOG_PATH = CONVERSATION_OWNERSHIP_CATALOG_PATH;

export type ConversationOwner = {
	readonly kind: "agent-team";
	readonly teamId: string;
	readonly teamSessionId: string;
	readonly role: "coordination" | "member";
};

export interface ConversationOwnershipRecord {
	readonly sessionPath: string;
	readonly owner: ConversationOwner;
	readonly title: string;
	readonly createdAt: number;
	readonly updatedAt: number;
	readonly workspaceKind?: TeamSessionWorkspaceKind;
	readonly workspaceId?: string;
	readonly cwd?: string;
}

interface ConversationOwnershipDocument {
	readonly schemaVersion: 1;
	readonly records: readonly ConversationOwnershipRecord[];
}

interface OwnershipIndex {
	readonly byPath: ReadonlyMap<string, ConversationOwnershipRecord>;
	readonly ownedKeys: ReadonlySet<string>;
	readonly byTeam: ReadonlyMap<string, readonly ConversationOwnershipRecord[]>;
}

/** 目录文件的解析结果按 (size, mtime, ino) 记一份：列表每重列一次都要过一遍归属过滤。 */
interface CachedOwnershipDocument {
	readonly ino: number;
	readonly size: number;
	readonly mtimeMs: number;
	readonly document: ConversationOwnershipDocument;
	readonly index: OwnershipIndex;
}

/**
 * 写入用「临时文件 + rename」完成，因此 ino 一定会变。
 *
 * 只比 size 与 mtime 会在同一毫秒内等长重写时读到旧内容，ino 把这种情形挡掉。
 */
function isUnchanged(cached: CachedOwnershipDocument, stats: Stats): boolean {
	return cached.ino === stats.ino && cached.size === stats.size && cached.mtimeMs === stats.mtimeMs;
}

export interface ConversationOwnershipCatalogPort {
	register(records: readonly ConversationOwnershipRecord[]): Promise<void>;
	removeByTeamSession?(teamId: string, teamSessionId: string): Promise<void>;
	listByTeam(teamId: string): Promise<readonly ConversationOwnershipRecord[]>;
	getOwner(sessionPath: string): Promise<ConversationOwner | undefined>;
	filterUserSessions<T extends { readonly path: string }>(sessions: readonly T[]): Promise<T[]>;
}

/**
 * Product ownership index above the runtime Conversation store.
 * Conversation files and runtime catalogs stay product-neutral; callers decide which owner view to expose.
 */
export class ConversationOwnershipCatalog implements ConversationOwnershipCatalogPort {
	private mutationTail: Promise<void> = Promise.resolve();
	private cachedRead: CachedOwnershipDocument | undefined;

	constructor(private readonly path = CATALOG_PATH) {}

	register(records: readonly ConversationOwnershipRecord[]): Promise<void> {
		if (records.length === 0) return Promise.resolve();
		const operation = this.mutationTail
			.catch(() => undefined)
			.then(async () => {
				const current = await this.read();
				const byPath = new Map(
					current.document.records.map((record) => [conversationOwnershipPathKey(record.sessionPath), record]),
				);
				for (const record of records) {
					byPath.set(conversationOwnershipPathKey(record.sessionPath), cloneRecord(record));
				}
				await atomicWriteJSONAsync(this.path, {
					schemaVersion: 1,
					records: [...byPath.values()],
				} satisfies ConversationOwnershipDocument);
				this.cachedRead = undefined;
			});
		this.mutationTail = operation;
		return operation;
	}

	removeByTeamSession(teamId: string, teamSessionId: string): Promise<void> {
		const operation = this.mutationTail
			.catch(() => undefined)
			.then(async () => {
				const current = await this.read();
				const records = current.document.records.filter(
					(record) => record.owner.teamId !== teamId || record.owner.teamSessionId !== teamSessionId,
				);
				if (records.length === current.document.records.length) return;
				await atomicWriteJSONAsync(this.path, {
					schemaVersion: 1,
					records,
				} satisfies ConversationOwnershipDocument);
				this.cachedRead = undefined;
			});
		this.mutationTail = operation;
		return operation;
	}

	async listByTeam(teamId: string): Promise<readonly ConversationOwnershipRecord[]> {
		return ((await this.read()).index.byTeam.get(teamId) ?? []).map(cloneRecord);
	}

	async getOwner(sessionPath: string): Promise<ConversationOwner | undefined> {
		const record = (await this.read()).index.byPath.get(conversationOwnershipPathKey(sessionPath));
		return record ? { ...record.owner } : undefined;
	}

	async filterUserSessions<T extends { readonly path: string }>(sessions: readonly T[]): Promise<T[]> {
		if (sessions.length === 0) return [];
		const owned = (await this.read()).index.ownedKeys;
		return sessions.filter((session) => !owned.has(conversationOwnershipPathKey(session.path)));
	}

	private async read(): Promise<CachedOwnershipView> {
		let stats: Stats;
		try {
			stats = await stat(this.path);
		} catch (error) {
			if (isMissingFile(error)) {
				this.cachedRead = undefined;
				return EMPTY_OWNERSHIP_VIEW;
			}
			throw error;
		}
		const cached = this.cachedRead;
		if (cached && isUnchanged(cached, stats)) return cached;
		try {
			const document = parseDocument(JSON.parse(await readFile(this.path, "utf8")));
			const entry: CachedOwnershipDocument = {
				ino: stats.ino,
				size: stats.size,
				mtimeMs: stats.mtimeMs,
				document,
				index: indexOwnershipDocument(document),
			};
			this.cachedRead = entry;
			return entry;
		} catch (error) {
			if (isMissingFile(error)) {
				this.cachedRead = undefined;
				return EMPTY_OWNERSHIP_VIEW;
			}
			throw error;
		}
	}
}

export const conversationOwnershipCatalog = new ConversationOwnershipCatalog();

interface CachedOwnershipView {
	readonly document: ConversationOwnershipDocument;
	readonly index: OwnershipIndex;
}

function indexOwnershipDocument(document: ConversationOwnershipDocument): OwnershipIndex {
	const byPath = new Map<string, ConversationOwnershipRecord>();
	const byTeam = new Map<string, ConversationOwnershipRecord[]>();
	for (const record of document.records) {
		byPath.set(conversationOwnershipPathKey(record.sessionPath), record);
		const team = byTeam.get(record.owner.teamId);
		if (team) team.push(record);
		else byTeam.set(record.owner.teamId, [record]);
	}
	return { byPath, ownedKeys: new Set(byPath.keys()), byTeam };
}

const EMPTY_OWNERSHIP_DOCUMENT: ConversationOwnershipDocument = { schemaVersion: 1, records: [] };
const EMPTY_OWNERSHIP_VIEW: CachedOwnershipView = {
	document: EMPTY_OWNERSHIP_DOCUMENT,
	index: indexOwnershipDocument(EMPTY_OWNERSHIP_DOCUMENT),
};

function parseDocument(value: unknown): ConversationOwnershipDocument {
	if (!isRecord(value) || value.schemaVersion !== 1 || !Array.isArray(value.records)) {
		throw new Error("Invalid Conversation ownership catalog");
	}
	return {
		schemaVersion: 1,
		records: value.records.map((record) => {
			if (
				!isRecord(record) ||
				typeof record.sessionPath !== "string" ||
				typeof record.title !== "string" ||
				typeof record.createdAt !== "number" ||
				typeof record.updatedAt !== "number" ||
				(record.workspaceKind !== undefined &&
					record.workspaceKind !== "team-default" &&
					record.workspaceKind !== "session" &&
					record.workspaceKind !== "project") ||
				(record.workspaceId !== undefined && typeof record.workspaceId !== "string") ||
				(record.cwd !== undefined && typeof record.cwd !== "string") ||
				!isRecord(record.owner) ||
				record.owner.kind !== "agent-team" ||
				typeof record.owner.teamId !== "string" ||
				typeof record.owner.teamSessionId !== "string" ||
				(record.owner.role !== "coordination" && record.owner.role !== "member")
			) {
				throw new Error("Invalid Conversation ownership record");
			}
			return record as unknown as ConversationOwnershipRecord;
		}),
	};
}

function cloneRecord(record: ConversationOwnershipRecord): ConversationOwnershipRecord {
	return { ...record, owner: { ...record.owner } };
}

export function conversationOwnershipPathKey(path: string): string {
	const absolute = resolve(path);
	return process.platform === "win32" ? absolute.toLocaleLowerCase("en-US") : absolute;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function isMissingFile(error: unknown): boolean {
	return isRecord(error) && error.code === "ENOENT";
}
