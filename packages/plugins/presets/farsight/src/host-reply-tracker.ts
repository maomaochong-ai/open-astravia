import type { ConversationEvent, ConversationState } from "@astravia-org/plugin-sdk";
import type {
	FarsightHostReply,
	FarsightHostReplyWatch,
	FarsightHostReplyWatchOptions,
} from "./companion";

export const DEFAULT_HOST_REPLY_TIMEOUT_MS = 180_000;

interface ReplySpot {
	sawTurnStart: boolean;
	expectedConversationId: string | null;
	options: FarsightHostReplyWatchOptions | undefined;
	finish(value: FarsightHostReply | null): void;
}

export interface FarsightHostReplyTrackerOptions {
	/** 会话变化时同步给宿主集成层（例如更新活动 store 的 conversationId）。 */
	onConversationChanged?: (conversation: ConversationState) => void;
}

/**
 * 跟踪宿主对话事件并把助手回复交还给发送任务：
 * - 发送前注册等待点，只有看到 turn-start 后的 turn-end 才会兑现，排队任务按创建顺序逐个兑现；
 * - message-updated 的 delta 聚合成流式文本，通过回调实时回传活动 store；
 * - 从无会话页新建会话时把等待点绑定到新会话；之后切换会话会以 session-changed 结束旧等待，
 *   不会把新会话的回复错配给旧任务。
 */
export class FarsightHostReplyTracker {
	private conversationId: string | null = null;
	private turnRunning = false;
	private turnAssistantText = "";
	private turnLiveText = "";
	private deltaSegmentActive = false;
	private readonly spots = new Set<ReplySpot>();
	private turnOwner: ReplySpot | null = null;

	constructor(private readonly callbacks: FarsightHostReplyTrackerOptions = {}) {}

	get activeConversationId(): string | null {
		return this.conversationId;
	}

	handleEvent(event: ConversationEvent): void {
		switch (event.type) {
			case "conversation-changed": {
				this.handleConversationChanged(event.conversation);
				return;
			}
			case "turn-start": {
				this.turnRunning = true;
				this.turnAssistantText = "";
				this.turnLiveText = "";
				this.deltaSegmentActive = false;
				for (const spot of this.spots) spot.sawTurnStart = false;
				const owner = this.spots.values().next().value as ReplySpot | undefined;
				this.turnOwner = owner ?? null;
				if (owner) {
					owner.sawTurnStart = true;
					owner.options?.onTurnStart?.();
				}
				return;
			}
			case "message-updated": {
				if (!this.turnRunning) return;
				if (!this.deltaSegmentActive) {
					this.deltaSegmentActive = true;
					this.turnLiveText = "";
					// 新助手消息的流式片段开始后，上一轮 message-added 的文本不再是本轮最终回复。
					this.turnAssistantText = "";
				}
				this.turnLiveText += event.delta;
				this.turnOwner?.options?.onText?.(this.turnLiveText, event.delta);
				return;
			}
			case "message-added": {
				if (event.message.role !== "assistant") return;
				this.deltaSegmentActive = false;
				const text = event.message.text ?? "";
				if (text.trim()) {
					this.turnAssistantText = text;
					this.turnLiveText = text;
					this.turnOwner?.options?.onText?.(text, "");
				}
				return;
			}
			case "turn-end": {
				this.turnRunning = false;
				const reply = (this.turnAssistantText || this.turnLiveText).trim();
				const sessionId = this.conversationId;
				const owner = this.turnOwner;
				this.turnOwner = null;
				for (const spot of this.spots) spot.sawTurnStart = false;
				this.turnAssistantText = "";
				this.turnLiveText = "";
				this.deltaSegmentActive = false;
				owner?.finish({ reply, stopReason: event.stopReason, sessionId });
				return;
			}
			default:
				return;
		}
	}

	private handleConversationChanged(conversation: ConversationState): void {
		const previous = this.conversationId;
		const nextId = conversation.id;
		if (nextId !== previous) {
			if (previous === null && nextId !== null) {
				// 新会话页发起任务时等待点在会话创建前注册：null -> 新会话把它绑定到这个新会话。
				for (const spot of this.spots) {
					if (spot.expectedConversationId === null) spot.expectedConversationId = nextId;
				}
			} else {
				for (const spot of [...this.spots]) {
					if (spot.expectedConversationId !== nextId) {
						spot.finish({ reply: "", stopReason: "session-changed" });
					}
				}
			}
		}
		this.conversationId = nextId;
		this.callbacks.onConversationChanged?.(conversation);
	}

	watch(options?: FarsightHostReplyWatchOptions): FarsightHostReplyWatch {
		let resolveReply: (value: FarsightHostReply | null) => void = () => undefined;
		const promise = new Promise<FarsightHostReply | null>((resolve) => {
			resolveReply = resolve;
		});
		let timer: ReturnType<typeof setTimeout> | undefined;
		let done = false;
		const spot: ReplySpot = {
			sawTurnStart: false,
			expectedConversationId: this.conversationId,
			options,
			finish: (value) => {
				if (done) return;
				done = true;
				if (timer !== undefined) clearTimeout(timer);
				this.spots.delete(spot);
				if (this.turnOwner === spot) this.turnOwner = null;
				resolveReply(value);
			},
		};
		const timeoutMs = Math.max(1000, options?.timeoutMs ?? DEFAULT_HOST_REPLY_TIMEOUT_MS);
		timer = setTimeout(() => spot.finish(null), timeoutMs);
		this.spots.add(spot);
		return { promise, dispose: () => spot.finish({ reply: "", stopReason: "disposed" }) };
	}

	dispose(): void {
		for (const spot of [...this.spots]) spot.finish({ reply: "", stopReason: "disposed" });
		this.turnOwner = null;
		this.turnRunning = false;
	}
}
