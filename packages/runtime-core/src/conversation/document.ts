import type { ToolPhase } from "@astravia/agent-core";
import type { AssistantMessage, UserMessage } from "@astravia/ai";
import type { PromptAttachmentRef } from "../contracts.js";
import type { ContextCompactionRecord, StoredSessionEvent } from "../kernel/contracts.js";
import type { RuntimeMessageOrigin } from "../runtime-execution-observation.js";
import { ConversationDocumentBuilder, isConversationDocumentEntryEvent } from "./document-state.js";
import type { ConversationAgentAuthorReference, ConversationUserAuthorReference } from "./message-contract.js";

export interface ConversationDocumentIdentity {
	readonly sessionId: string;
	readonly createdAt: number;
	/** 创建该 Conversation 的平级主 Agent；不是 revision 或 Instance 代际。 */
	readonly agentId?: string;
	readonly cwd?: string;
	readonly parentSessionPath?: string;
	readonly parentEntryId?: string;
}

export interface ConversationDocumentEntryBase {
	readonly id: string;
	readonly parentId: string | null;
	readonly timestamp: string;
}

export interface ConversationDocumentLegacyMessageEntry extends ConversationDocumentEntryBase {
	readonly type: "message";
	readonly kind?: never;
	/** Present on records written by identity-complete runtimes. */
	readonly turnId?: string;
	readonly messageId?: string;
	/** Legacy sessions may contain extension-specific AgentMessage variants. */
	readonly message: unknown;
	readonly origin?: RuntimeMessageOrigin;
}

export interface ConversationDocumentUserMessageEntry extends ConversationDocumentEntryBase {
	readonly type: "message";
	readonly kind: "user";
	readonly turnId: string;
	readonly author: ConversationUserAuthorReference;
	readonly message: UserMessage;
	readonly attachments?: readonly PromptAttachmentRef[];
	readonly origin?: RuntimeMessageOrigin;
}

export interface ConversationDocumentAgentMessageEntry extends ConversationDocumentEntryBase {
	readonly type: "message";
	readonly kind: "agent";
	readonly turnId: string;
	readonly author: ConversationAgentAuthorReference;
	readonly message: AssistantMessage;
	readonly origin?: RuntimeMessageOrigin;
}

export type ConversationDocumentMessageEntry =
	| ConversationDocumentLegacyMessageEntry
	| ConversationDocumentUserMessageEntry
	| ConversationDocumentAgentMessageEntry;

export interface ConversationDocumentCompactionEntry extends ConversationDocumentEntryBase {
	readonly type: "compaction";
	readonly summary: string;
	readonly firstKeptEntryId: string;
	readonly tokensBefore: number;
	readonly details?: unknown;
	readonly fromHook?: boolean;
	/** Native records persist the exact model-visible summary message. */
	readonly summaryMessage?: UserMessage;
	readonly reason?: ContextCompactionRecord["reason"];
	/** Automatic compaction belongs to the Turn that triggered it; manual compaction has none. */
	readonly turnId?: string;
}

export interface ConversationDocumentBranchSummaryEntry extends ConversationDocumentEntryBase {
	readonly type: "branch_summary";
	readonly fromId: string;
	readonly summary: string;
	readonly details?: unknown;
	readonly fromHook?: boolean;
}

export interface ConversationDocumentCustomEntry extends ConversationDocumentEntryBase {
	readonly type: "custom";
	readonly customType: string;
	readonly data?: unknown;
}

export interface ConversationDocumentCustomMessageEntry extends ConversationDocumentEntryBase {
	readonly type: "custom_message";
	readonly customType: string;
	readonly content: unknown;
	readonly details?: unknown;
	readonly display: boolean;
	readonly modelVisible?: boolean;
}

export interface ConversationDocumentThinkingLevelEntry extends ConversationDocumentEntryBase {
	readonly type: "thinking_level_change";
	readonly thinkingLevel: string;
}

export interface ConversationDocumentModelEntry extends ConversationDocumentEntryBase {
	readonly type: "model_change";
	readonly provider: string;
	readonly modelId: string;
}

export interface ConversationDocumentLabelEntry extends ConversationDocumentEntryBase {
	readonly type: "label";
	readonly targetId: string;
	readonly label?: string;
}

export interface ConversationDocumentSessionInfoEntry extends ConversationDocumentEntryBase {
	readonly type: "session_info";
	readonly name?: string;
}

export interface ConversationDocumentToolTimingEntry extends ConversationDocumentEntryBase {
	readonly type: "tool_timing";
	readonly toolCallId: string;
	readonly toolName: string;
	readonly startedAt: number;
	readonly durationMs: number;
	readonly phases: readonly ToolPhase[];
}

export type ConversationDocumentEntry =
	| ConversationDocumentMessageEntry
	| ConversationDocumentCompactionEntry
	| ConversationDocumentBranchSummaryEntry
	| ConversationDocumentCustomEntry
	| ConversationDocumentCustomMessageEntry
	| ConversationDocumentThinkingLevelEntry
	| ConversationDocumentModelEntry
	| ConversationDocumentLabelEntry
	| ConversationDocumentSessionInfoEntry
	| ConversationDocumentToolTimingEntry;

export interface ConversationDocument {
	readonly identity: ConversationDocumentIdentity;
	/** Number of persisted Kernel events already applied to this read model. */
	readonly journalVersion: number;
	/** Optimistic document revision; advances for message entries and document commands. */
	readonly revision: number;
	readonly entries: readonly ConversationDocumentEntry[];
	readonly activeLeafId: string | null;
	readonly name?: string;
}

export interface ConversationDocumentEntryReference {
	readonly id: string;
	readonly parentId: string | null;
	readonly timestamp: string;
}

export interface ConversationDocumentReader {
	readDocument(sessionId: string): Promise<ConversationDocument>;
}

export function createEmptyConversationDocument(identity: ConversationDocumentIdentity): ConversationDocument {
	return { identity, journalVersion: 0, revision: 0, entries: [], activeLeafId: null };
}

/** 从经过 Storage 边界校验的续接 seed 重建目标 Conversation Document。 */
export function createSeededConversationDocument(
	identity: ConversationDocumentIdentity,
	entries: readonly ConversationDocumentEntry[],
	activeLeafId: string | null,
): ConversationDocument {
	assertConversationDocumentGraph(entries, activeLeafId);
	return {
		identity,
		journalVersion: 0,
		revision: entries.length,
		entries: [...entries],
		activeLeafId,
	};
}

/** 校验独立于持久化格式的 Conversation Document 图约束。 */
export function assertConversationDocumentGraph(
	entries: readonly ConversationDocumentEntry[],
	activeLeafId: string | null,
): void {
	const byId = new Map<string, ConversationDocumentEntry>();
	for (const entry of entries) {
		if (byId.has(entry.id)) throw new Error(`Conversation document entry already exists: ${entry.id}`);
		byId.set(entry.id, entry);
	}
	for (const entry of entries) {
		if (entry.parentId && !byId.has(entry.parentId)) {
			throw new Error(`Conversation document parent does not exist: ${entry.parentId}`);
		}
		const ancestors = new Set<string>([entry.id]);
		let parentId = entry.parentId;
		while (parentId) {
			if (ancestors.has(parentId)) throw new Error(`Conversation document contains a cycle at ${parentId}`);
			ancestors.add(parentId);
			parentId = byId.get(parentId)?.parentId ?? null;
		}
		if (entry.type === "branch_summary" && entry.fromId !== "root" && !byId.has(entry.fromId)) {
			throw new Error(`Conversation document branch summary source does not exist: ${entry.fromId}`);
		}
		if (entry.type === "label" && !byId.has(entry.targetId)) {
			throw new Error(`Conversation document label target does not exist: ${entry.targetId}`);
		}
		if (entry.type === "compaction") {
			if (!byId.has(entry.firstKeptEntryId)) {
				throw new Error(`Conversation document first kept entry does not exist: ${entry.firstKeptEntryId}`);
			}
			if (
				!isAncestorOrSelf(byId, entry.firstKeptEntryId, entry.id) &&
				!isAncestorOrSelf(byId, entry.id, entry.firstKeptEntryId)
			) {
				throw new Error(
					`Conversation document first kept entry is not on the same branch: ${entry.firstKeptEntryId}`,
				);
			}
		}
	}
	if (activeLeafId && !byId.has(activeLeafId)) {
		throw new Error(`Conversation document active leaf does not exist: ${activeLeafId}`);
	}
}

export {
	ConversationDocumentBuilder,
	type ConversationDocumentEntryEvent,
	type ConversationDocumentEntryPersistence,
	type ConversationEntriesAppendLineage,
	conversationDocumentAppendedBranchEntries,
	conversationDocumentEntryPersistence,
	conversationEntriesAppendLineage,
	isConversationDocumentEntryEvent,
	nativeConversationEntryId,
} from "./document-state.js";

/**
 * Apply one persisted Kernel event to the independent conversation read model.
 *
 * `knownEntryIds` 是调用方为批量折叠维护的 id 索引，保留以兼容旧调用方；
 * 新的批量折叠应直接使用 `ConversationDocumentBuilder`。
 */
export function applyStoredEventToConversationDocument(
	document: ConversationDocument,
	event: StoredSessionEvent,
	sequence: number,
	reference?: ConversationDocumentEntryReference,
	knownEntryIds?: Set<string>,
): ConversationDocument {
	if (event.sessionId !== document.identity.sessionId) {
		throw new Error(`Conversation document ${document.identity.sessionId} cannot apply event for ${event.sessionId}`);
	}
	if (sequence !== document.journalVersion + 1) {
		throw new Error(`Conversation document journal sequence ${sequence} does not follow ${document.journalVersion}`);
	}
	if (!isConversationDocumentEntryEvent(event)) {
		return { ...document, journalVersion: sequence };
	}
	const builder = new ConversationDocumentBuilder(document);
	const addedEntryId = builder.applyStoredEvent(event, sequence, reference);
	if (addedEntryId) knownEntryIds?.add(addedEntryId);
	return builder.build();
}

function isAncestorOrSelf(
	byId: ReadonlyMap<string, ConversationDocumentEntry>,
	ancestorId: string,
	descendantId: string,
): boolean {
	let currentId: string | null = descendantId;
	while (currentId) {
		if (currentId === ancestorId) return true;
		currentId = byId.get(currentId)?.parentId ?? null;
	}
	return false;
}
