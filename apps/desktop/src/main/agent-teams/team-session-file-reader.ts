import { stat } from "node:fs/promises";
import { dirname } from "node:path";
import type { HistoryEntry } from "@astravia/runtime-core";
import { type ConversationDocument, projectConversationDocumentHistory } from "@astravia/runtime-core/conversation";
import { FileConversationRepository, resolveSessionIdFromPath } from "@astravia/runtime-node/conversation";

interface CachedTeamConversationDocument {
	readonly size: number;
	readonly mtimeMs: number;
	readonly document: Promise<ConversationDocument>;
}

/** 切换团队会话会反复读同一份协调会话文档；文件未变时复用解析结果，变更后按 mtime/size 失效。 */
const documentCache = new Map<string, CachedTeamConversationDocument>();
const DOCUMENT_CACHE_LIMIT = 8;

async function cachedDocument(sessionId: string, sessionPath: string): Promise<ConversationDocument> {
	let stats: { readonly size: number; readonly mtimeMs: number };
	try {
		stats = await stat(sessionPath);
	} catch {
		documentCache.delete(sessionPath);
		throw new Error(`Team Conversation file is unavailable: ${sessionPath}`);
	}
	const cached = documentCache.get(sessionPath);
	if (cached && cached.size === stats.size && cached.mtimeMs === stats.mtimeMs) {
		return cached.document;
	}
	const directory = dirname(sessionPath);
	const document = (async () => {
		const repository = new FileConversationRepository({ rootDir: directory });
		try {
			return await repository.readDocument(sessionId);
		} finally {
			await repository.close();
		}
	})();
	const entry: CachedTeamConversationDocument = { size: stats.size, mtimeMs: stats.mtimeMs, document };
	documentCache.delete(sessionPath);
	documentCache.set(sessionPath, entry);
	while (documentCache.size > DOCUMENT_CACHE_LIMIT) {
		const oldest = documentCache.keys().next();
		if (oldest.done) break;
		documentCache.delete(oldest.value);
	}
	void document.catch(() => {
		if (documentCache.get(sessionPath) === entry) documentCache.delete(sessionPath);
	});
	return document;
}

/**
 * Reads a native Conversation directly from its JSONL file. This is deliberately
 * a read-only bootstrap adapter: it does not construct a Runtime or register an
 * active session. Runtime restoration remains the responsibility of the service.
 */
export async function readTeamConversationDocument(
	conversationSessionId: string,
	sessionPath: string,
): Promise<ConversationDocument> {
	if (resolveTeamConversationSessionId(sessionPath) !== conversationSessionId) {
		throw new Error("Team Conversation path does not match its session id");
	}
	return await cachedDocument(conversationSessionId, sessionPath);
}

/** Returns the native Conversation id encoded by a Team Conversation path. */
export function resolveTeamConversationSessionId(sessionPath: string): string {
	const conversationSessionId = resolveSessionIdFromPath(dirname(sessionPath), sessionPath);
	if (!conversationSessionId) {
		throw new Error(`Team Conversation path does not match its session id: ${sessionPath}`);
	}
	return conversationSessionId;
}

/** Reads the same persisted history contract consumed by the ordinary Chat UI. */
export async function readTeamConversationHistory(
	conversationSessionId: string,
	sessionPath: string,
): Promise<HistoryEntry[]> {
	return projectConversationDocumentHistory(await readTeamConversationDocument(conversationSessionId, sessionPath));
}
