import type { Message } from "@astravia/ai";
import type { ContextCompositionReport } from "../context-composition/contracts.js";
import type { HistoryEntry } from "../contracts.js";
import { conversationDocumentMessage, selectConversationDocumentMessages } from "../conversation/commands.js";
import {
	applyStoredEventToConversationDocument,
	type ConversationDocument,
	conversationDocumentAppendedBranchEntries,
} from "../conversation/document.js";
import { type ConversationHistoryProjection, projectConversationHistory } from "../conversation/history-projection.js";
import type { StoredConversation, StoredSessionEvent } from "../kernel/contracts.js";
import type { ContextCompactionEligibility } from "../session-context-state.js";
import type { RuntimeSessionState } from "./session-ports.js";

export interface RuntimeSessionIdentity {
	/** 持久化 Session 所属的平级主 Agent；revision/Instance 仍由运行时代际管理。 */
	readonly agentId?: string;
	readonly cwd?: string;
	/** 宿主持有的持久化会话制品位置；Runtime 不解释其格式。 */
	readonly sessionDirectory?: string;
	readonly sessionPath?: string;
	readonly parentSessionPath?: string;
	/**
	 * 分叉来源在**父会话**中的 entry id，命名空间属于父会话，不是本会话的文档节点 id。
	 * 分叉写盘时若为避让事件编号冲突而改名（`fork-event-N`），该字段仍保持父会话原值；
	 * 需要在本会话内定位该节点时必须自行做同样的映射，不能假定两处 id 一致。
	 */
	readonly parentEntryId?: string;
}

export type RuntimeDynamicState = Pick<
	RuntimeSessionState,
	"contextPercent" | "contextWindow" | "contextTokens" | "compactionThresholdTokens" | "activeToolNames"
> & {
	readonly contextComposition?: ContextCompositionReport;
};

/** 由 Runtime Composition Root 提供上下文和当前 Snapshot 的实时只读状态。 */
export interface RuntimeStateSource {
	read(): RuntimeDynamicState;
	readCompactionEligibility?(document: ConversationDocument): ContextCompactionEligibility;
}

/**
 * 已持久化 Conversation 的同步消息投影。
 *
 * Repository 仍是事实来源；Backend 创建或恢复完成后先加载一次，随后只在
 * 会话文档事件已成功持久化并发布时更新投影，因此 RuntimeHost 无需把既有同步
 * 读取 API 改成异步，也不会在每次读取时重新访问文件。
 */
export class RuntimeSessionProjection {
	private sessionId: string;
	private readonly messages: Message[];
	private document: ConversationDocument;
	/**
	 * 历史投影缓存。保留上一次的完整 projection 而不只是 history，这样下一次读取
	 * 可以按分支公共前缀复用已经投影好的条目，而不是每次重投影整份文档。
	 */
	private historyProjection: ConversationHistoryProjection | undefined;
	private historyProjectionDocument: ConversationDocument | undefined;

	constructor(conversation: StoredConversation, document: ConversationDocument) {
		if (conversation.sessionId !== document.identity.sessionId) {
			throw new Error(
				`Conversation ${conversation.sessionId} does not match document ${document.identity.sessionId}`,
			);
		}
		if (conversation.version !== document.journalVersion) {
			throw new Error(
				`Conversation version ${conversation.version} does not match document journal ${document.journalVersion}`,
			);
		}
		this.sessionId = conversation.sessionId;
		this.messages = [...selectConversationDocumentMessages(document)];
		this.document = document;
	}

	apply(event: StoredSessionEvent): void {
		if (event.sessionId !== this.sessionId) {
			throw new Error(`Projection ${this.sessionId} cannot apply event for ${event.sessionId}`);
		}
		const previous = this.document;
		const next = applyStoredEventToConversationDocument(previous, event, previous.journalVersion + 1);
		this.replaceDocumentState(next);
	}

	replaceDocument(document: ConversationDocument): void {
		if (document.identity.sessionId !== this.sessionId) {
			throw new Error(`Projection ${this.sessionId} cannot use document for ${document.identity.sessionId}`);
		}
		if (document.journalVersion < this.document.journalVersion) {
			throw new Error(
				`Document journal ${document.journalVersion} is behind projection ${this.document.journalVersion}`,
			);
		}
		if (document === this.document) return;
		this.replaceDocumentState(document);
	}

	replaceConversation(conversation: StoredConversation, document: ConversationDocument): void {
		assertMatchingConversation(conversation, document);
		this.sessionId = conversation.sessionId;
		this.historyProjection = undefined;
		this.historyProjectionDocument = undefined;
		this.replaceDocumentState(document);
	}

	readMessages(): readonly Message[] {
		return [...this.messages];
	}

	readMessageCount(): number {
		return this.messages.length;
	}

	readHistory(): readonly HistoryEntry[] {
		if (this.historyProjection && this.historyProjectionDocument === this.document) {
			return this.historyProjection.history;
		}
		const projection = projectConversationHistory(this.document, this.historyProjection);
		this.historyProjection = projection;
		this.historyProjectionDocument = this.document;
		return projection.history;
	}

	readDocument(): ConversationDocument {
		return this.document;
	}

	private replaceDocumentState(document: ConversationDocument): void {
		const previous = this.document;
		this.document = document;
		if (previous.entries === document.entries) {
			if (previous.activeLeafId !== document.activeLeafId) this.rebuildMessages(document);
			return;
		}
		if (this.appendMessages(previous, document)) return;
		this.rebuildMessages(document);
	}

	private appendMessages(previous: ConversationDocument, document: ConversationDocument): boolean {
		const branch = conversationDocumentAppendedBranchEntries(document, previous.entries, previous.activeLeafId);
		if (!branch) return false;
		for (const entry of branch) {
			const message = conversationDocumentMessage(entry);
			if (message) this.messages.push(message);
		}
		return true;
	}

	private rebuildMessages(document: ConversationDocument): void {
		this.messages.splice(0, this.messages.length, ...selectConversationDocumentMessages(document));
	}
}

function assertMatchingConversation(conversation: StoredConversation, document: ConversationDocument): void {
	if (conversation.sessionId !== document.identity.sessionId) {
		throw new Error(`Conversation ${conversation.sessionId} does not match document ${document.identity.sessionId}`);
	}
	if (conversation.version !== document.journalVersion) {
		throw new Error(
			`Conversation version ${conversation.version} does not match document journal ${document.journalVersion}`,
		);
	}
}
