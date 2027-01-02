import type { Usage } from "@astravia/ai";
import type { PromptAttachmentRef, PromptResourceRef } from "@astravia/runtime-core";
import type { InputSegment } from "@shared/lib/input-tokens";
import type { BrowserCapture } from "../../../shared/browser-capture";
import type { ContentBlock } from "./content-blocks";
import type { ConversationWakeReason } from "./wake";

export interface ConversationMessageViewModelBase {
	id: string;
	entryId?: string;
	/** Optional UI-only key for feeds that aggregate multiple storage scopes. */
	renderKey?: string;
	parentId?: string | null;
	turnId: string;
	authorId: string;
	timestamp?: number;
}

export interface ConversationUserMessageViewModel extends ConversationMessageViewModelBase {
	kind: "user";
	role: "user";
	deliveryPhase: "pending" | "completed" | "failed";
	/** 已从队列引导到当前回合，等待下一个工具间隙真正注入；真实消息落盘后清除。 */
	guidePending?: boolean;
	text: string;
	/** Renderer snapshot of the input editor; absent on legacy/restored messages. */
	inputSegments?: readonly InputSegment[];
	branch?: ConversationMessageBranchViewModel;
	images?: ConversationMessageImageViewModel[];
	model?: { provider: string; id: string };
	appshot?: AppshotAttachment;
	mentionedFiles?: MentionedFile[];
	settingsAssistTabId?: string;
	promptRef?: PromptResourceRef;
	attachments?: PromptAttachmentRef[];
	memberMentions?: ConversationMemberMentionViewModel[];
	browserCaptures?: BrowserCapture[];
}

export interface ConversationMemberMentionViewModel {
	readonly participantId: string;
	readonly handle: string;
	readonly start: number;
	readonly end: number;
}

export interface ConversationAgentMessageViewModel extends ConversationMessageViewModelBase {
	kind: "agent";
	role: "assistant";
	phase: "pending" | "streaming" | "completed" | "failed" | "aborted" | "waiting";
	/** Optional derived plain text used by search/export; rich rendering always uses blocks. */
	text?: string;
	blocks: ContentBlock[];
	usages?: Usage[];
	startedAt?: number;
	/** Live provider invocation boundary, distinct from the optimistic send time. */
	modelRequestStartedAt?: number;
	endedAt?: number;
	durationSeconds?: number;
	/** What woke the agent, when this reply's Turn started without a user message. */
	wakeReasons?: readonly ConversationWakeReason[];
}

export type ConversationMessageViewModel = ConversationUserMessageViewModel | ConversationAgentMessageViewModel;

export interface ConversationMessageBranchViewModel {
	siblings: string[];
	index: number;
}

export interface ConversationMessageImageViewModel {
	data: string;
	mimeType: string;
	name: string;
}

export interface AppshotAttachment {
	id: string;
	appName: string;
	windowTitle: string;
	documentPath: string | null;
	imagePath: string | null;
	iconPath: string | null;
	textPath: string | null;
	capturedAt: number;
}

export interface MentionedFile {
	path: string;
	name: string;
	isDirectory: boolean;
	sizeBytes?: number;
}

export interface ConversationCompactionEventViewModel {
	readonly kind: "compaction";
	readonly summary: string;
}

export type ConversationTimelineItemViewModel<EventViewModel extends { readonly kind: string }> =
	| ConversationMessageViewModel
	| {
			readonly kind: "event";
			readonly id: string;
			readonly entryId?: string;
			/** Optional UI-only key for feeds that aggregate multiple storage scopes. */
			readonly renderKey?: string;
			readonly timestamp?: number;
			readonly event: EventViewModel;
	  };

export interface ConversationParticipantViewModel {
	readonly id: string;
	readonly kind: "user" | "agent";
	readonly name: string;
	/** Optional persisted mention handle used by Team user-message tokens. */
	readonly handle?: string;
	readonly avatar?: string;
	readonly blueprintId?: string;
}

export type ConversationFeedItemViewModel<EventViewModel> =
	| { readonly kind: "message"; readonly id: string; readonly message: ConversationMessageViewModel }
	| { readonly kind: "event"; readonly id: string; readonly event: EventViewModel };
