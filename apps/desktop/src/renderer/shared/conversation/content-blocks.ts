import type { CardDescriptor } from "@astravia-org/plugin-sdk";
import type { DesktopMcpAppAttachment } from "@preload/api";
import type { CodemodeUiDetails } from "./codemode-details";

export type ChatErrorKind =
	| "rate_limit"
	| "quota"
	// 企业管理后台的模型权限 / 组织状态限制：需要管理员在控制台处理，不是用户密钥失效。
	| "entitlement"
	| "network"
	| "auth"
	| "server"
	// 模型撞上输出上限且自动续接失败：不是网络/服务方故障，用户需要换模型或拆小任务。
	| "truncated"
	| "unknown";

export interface TextBlock {
	type: "text";
	id: string;
	text: string;
}

export interface ThinkingBlock {
	type: "thinking";
	id: string;
	text: string;
	/** When the model call that wrote it began. */
	requestedAt?: number;
}

export interface ToolPhaseInfo {
	label: string;
	atMs: number;
}

export interface ToolImagePreview {
	data: string;
	mimeType: string;
	/** Optional `astravia-asset://media/...` URL when main process externalized the image payload for IPC. */
	url?: string;
	originalPath?: string;
	originalMimeType?: string;
	originalSizeBytes?: number;
	originalWidth?: number;
	originalHeight?: number;
	processedSizeBytes?: number;
	processedWidth?: number;
	processedHeight?: number;
	wasResized?: boolean;
}

export interface ToolAudioPreview {
	data: string;
	mimeType: string;
}

export interface ToolCallUiDetails {
	diff?: string;
	firstChangedLine?: number;
	askUserQuestion?: AskUserQuestionResolution;
	planReview?: PlanReviewResolution;
	knowledge?: KnowledgeToolUiDetails;
	/** `tool_search` 的原始 details：检索卡自己解析，缺失即回退到通用结果块。 */
	toolSearch?: unknown;
	codemode?: CodemodeUiDetails;
}

/** exit_plan_mode 的审批结论；`plan` 是用户批准的定稿（可能与模型提交的不同）。 */
export interface PlanReviewResolution {
	decision: "approve" | "revise" | "cancelled";
	plan?: string;
}

export type KnowledgeToolUiDetails =
	| {
			kind: "filter";
			count: number;
			pages: Array<{ id: string; absolutePath: string; title: string; summary: string; tags: string[] }>;
	  }
	| { kind: "tags"; tags: Array<{ tag: string; count: number }> }
	| { kind: "write"; action: string; id: string; absolutePath: string; movedFrom?: string };

export interface QuestionOption {
	readonly label: string;
	readonly description: string;
	readonly badges?: readonly string[];
}

export interface QuestionItem {
	readonly question: string;
	readonly header: string;
	readonly options: readonly QuestionOption[];
	readonly multiSelect?: boolean;
}

export interface QuestionAnswer {
	question: string;
	answers: string[];
}

export interface AskUserQuestionResolution {
	cancelled: boolean;
	answers: QuestionAnswer[];
}

export interface PendingQuestion {
	readonly requestId: string;
	readonly sessionId: string;
	readonly questions: readonly QuestionItem[];
}

export interface ToolCallBlock {
	type: "tool_call";
	toolCallId: string;
	toolName: string;
	args: Record<string, unknown>;
	status: "pending" | "success" | "error" | "cancelled";
	result?: string;
	imagePreview?: ToolImagePreview;
	imagePreviews?: ToolImagePreview[];
	audioPreviews?: ToolAudioPreview[];
	mcpApp?: DesktopMcpAppAttachment;
	uiDetails?: ToolCallUiDetails;
	cards?: CardDescriptor[];
	isError?: boolean;
	/** When the model call that asked for it began; `startedAt` is when it ran. */
	requestedAt?: number;
	/** When its result was recorded; for history without execution timing. */
	endedAt?: number;
	startedAt?: number;
	durationMs?: number;
	phases?: ToolPhaseInfo[];
	currentPhase?: string;
}

export interface ToolResultBlock {
	type: "tool_result";
	toolCallId: string;
	toolName: string;
	content: string;
	isError: boolean;
}

export interface ErrorBlock {
	type: "error";
	id: string;
	turnId?: string;
	text: string;
	kind: ChatErrorKind;
	attempts?: number;
	repeated?: number;
	details?: ChatErrorDetails;
}

/** Automatic context compaction, shown as a step of the reply whose Turn triggered it. */
export interface CompactionBlock {
	type: "compaction";
	id: string;
	status: "running" | "success" | "error" | "skipped";
	summary?: string;
	tokensBefore?: number;
	errorMessage?: string;
	skipReason?: string;
}

export interface ChatErrorDetails {
	code?: string;
	origin?: "runtime" | "provider" | "tool" | "extension";
	retryable?: boolean;
	statusCode?: number;
	provider?: string;
	modelId?: string;
	requestId?: string;
	providerCode?: string;
	phase?: "resolve" | "request" | "response" | "stream" | "decode";
	retryAfterMs?: number;
}

export type ContentBlock = TextBlock | ThinkingBlock | ToolCallBlock | ToolResultBlock | ErrorBlock | CompactionBlock;
