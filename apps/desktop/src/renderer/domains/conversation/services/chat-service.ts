import type { Usage } from "@astravia/ai";
import type { HistoryEntry, PromptAttachmentRef, PromptResourceRef } from "@astravia/runtime-core";
import { readMcpAppAttachment, selectMcpMediaCandidates } from "@astravia/runtime-mcp/browser";
import type { CardDescriptor } from "@astravia-org/plugin-sdk";
import {
	type ConversationAgentMessageViewModel,
	type ConversationWakeReason,
	createConversationAgentMessage,
	createConversationUserMessage,
	readConversationWakeReason,
	withRequestedAt,
} from "@shared/conversation";
import { isAttachmentPath, isImagePath } from "@shared/lib/input-tokens";
import { pathBasename } from "@shared/lib/utils";
import type {
	AskUserQuestionResolution,
	ChatConversationItem,
	ChatErrorDetails,
	CompactionBlock,
	ContentBlock,
	KnowledgeToolUiDetails,
	PlanReviewResolution,
	ToolAudioPreview,
	ToolCallBlock,
	ToolCallUiDetails,
	ToolImagePreview,
} from "@shared/store/atoms";
import { APP_ASSET_PROTOCOL_SCHEME } from "../../../../shared/app-asset-protocol";
import { BROWSER_CAPTURE_CONTEXT, parseBrowserCaptureContext } from "../../../../shared/browser-capture";
import { parseCodemodeDetails } from "../../../shared/conversation/codemode-details";
import {
	asPluginConversationTurn,
	PLUGIN_TURN_CUSTOM_TYPE,
	pluginTurnFeedItemId,
} from "../../../shared/conversation/plugin-turn";
import { classifyChatError } from "./classifyChatError";
import { toCompactionDisplaySummary } from "./compaction-display-summary";
import { conversationAssistantMessageId } from "./conversation-message-identity";

export function toChatErrorDetails(
	error:
		| {
				code?: unknown;
				origin?: unknown;
				retryable?: unknown;
				details?: unknown;
				provider?: unknown;
				modelId?: unknown;
		  }
		| null
		| undefined,
): ChatErrorDetails | undefined {
	const details = error?.details && typeof error.details === "object" ? error.details : undefined;
	const source = details && !Array.isArray(details) ? (details as Record<string, unknown>) : {};
	const result: ChatErrorDetails = {};
	if (typeof error?.code === "string" && error.code.trim()) result.code = error.code.trim();
	if (
		error?.origin === "runtime" ||
		error?.origin === "provider" ||
		error?.origin === "tool" ||
		error?.origin === "extension"
	) {
		result.origin = error.origin;
	}
	if (typeof error?.retryable === "boolean") result.retryable = error.retryable;
	if (typeof error?.provider === "string" && error.provider.trim()) result.provider = error.provider.trim();
	if (typeof error?.modelId === "string" && error.modelId.trim()) result.modelId = error.modelId.trim();
	if (typeof source.statusCode === "number" && Number.isFinite(source.statusCode))
		result.statusCode = source.statusCode;
	if (typeof source.provider === "string" && source.provider.trim()) result.provider = source.provider.trim();
	if (typeof source.modelId === "string" && source.modelId.trim()) result.modelId = source.modelId.trim();
	if (typeof source.requestId === "string" && source.requestId.trim()) result.requestId = source.requestId.trim();
	if (typeof source.providerCode === "string" && source.providerCode.trim())
		result.providerCode = source.providerCode.trim();
	if (
		source.phase === "resolve" ||
		source.phase === "request" ||
		source.phase === "response" ||
		source.phase === "stream" ||
		source.phase === "decode"
	) {
		result.phase = source.phase;
	}
	if (typeof source.retryAfterMs === "number" && Number.isFinite(source.retryAfterMs))
		result.retryAfterMs = source.retryAfterMs;
	return Object.keys(result).length > 0 ? result : undefined;
}

// ═══════════════════════════════════════════════════════════════════════════════
// Message conversion helpers
// ═══════════════════════════════════════════════════════════════════════════════

/** Extract plain text from a message content (string or content-part array). */
export function extractText(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return (content as Array<{ type: string; text?: string }>)
		.filter((p) => p.type === "text" && typeof p.text === "string")
		.map((p) => p.text!)
		.join("");
}

/** Extract text from an array of result content blocks. */
export function extractResultText(result: unknown): string {
	if (typeof result === "string") return result;
	if (result && typeof result === "object" && "content" in result) {
		const r = result as { content?: Array<{ type: string; text?: string }> };
		return (r.content ?? [])
			.filter((c) => c.type === "text" && c.text)
			.map((c) => c.text!)
			.join("\n");
	}
	return "";
}

/**
 * Attachment prefixes written by the client always use absolute paths:
 * - @panel / drag-drop / explorer → absolute workspace path
 * - persistImages / appshot → absolute path under image-cache
 * Hand-typed "@foo" or "@src/bar.ts" (relative / non-path) must stay in the body.
 */
export const isUserMessageAttachmentPath = isAttachmentPath;

/** System-injected attachment paths (images / appshot), not panel file badges. */
export function isSystemAttachmentPath(path: string): boolean {
	return /[/\\]image-cache[/\\]/.test(path);
}

export const isUserImageFile = isImagePath;

/**
 * Parse prefixes from user message text: /skill:<name> and @<path> lines (legacy /scene: prefixes read as skills).
 * Each @ line must end with a literal newline AND look like an absolute attachment path;
 * hand-typed "@something" / "@rel/path" is kept in the body (not a file badge).
 */
export function parseUserPrefixes(text: string): {
	skillName: string | null;
	skillType: "skill" | null;
	files: string[];
	body: string;
} {
	let remaining = text;
	let skillName: string | null = null;
	let skillType: "skill" | null = null;
	const files: string[] = [];

	const skillMatch = remaining.match(/^\/(skill|scene):([^\n]+)\n?([\s\S]*)$/);
	if (skillMatch) {
		skillType = "skill";
		skillName = skillMatch[2].trim();
		remaining = skillMatch[3];
	}

	while (true) {
		const fileMatch = remaining.match(/^@([^\n]+)\n([\s\S]*)$/);
		if (!fileMatch) break;
		const path = fileMatch[1].trim();
		// Stop at first non-attachment @ line so hand-typed multi-line text stays in body.
		if (!isUserMessageAttachmentPath(path)) break;
		files.push(path);
		remaining = fileMatch[2];
	}

	return { skillName, skillType, files, body: remaining };
}

/** Panel-selected files only (exclude image-cache / appshot system attachments). */
export function toMentionedFilesFromPrefixes(files: string[]): Array<{
	path: string;
	name: string;
	isDirectory: boolean;
}> {
	return files
		.filter((p) => !isSystemAttachmentPath(p))
		.map((p) => ({
			path: p,
			name: pathBasename(p),
			isDirectory: false,
		}));
}

function asRecord(value: unknown): Record<string, unknown> | null {
	return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function asFiniteNumber(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function base64SizeBytes(data: string): number {
	const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
	return Math.max(0, Math.floor((data.length * 3) / 4) - padding);
}

export function extractToolImagePreview(result: unknown, details: unknown): ToolImagePreview | undefined {
	return extractToolImagePreviews(result, details)[0];
}

function isExternalizedMediaUrl(value: unknown): value is string {
	return typeof value === "string" && value.startsWith(`${APP_ASSET_PROTOCOL_SCHEME}://media/`);
}

export function extractToolImagePreviews(result: unknown, details: unknown): ToolImagePreview[] {
	const resultRecord = asRecord(result);
	const content = Array.isArray(resultRecord?.content) ? resultRecord.content : Array.isArray(result) ? result : [];
	const candidates = content.filter(
		(part): part is { type: "image"; data: string; mimeType: string; url?: string; sizeBytes?: number } => {
			const record = asRecord(part);
			return record?.type === "image" && typeof record.data === "string" && typeof record.mimeType === "string";
		},
	);
	// Main process externalized large tool images into astravia-asset:// URLs before IPC and cleared
	// their base64 data. Those are trusted local assets, not untrusted MCP payloads, so keep them
	// while still running inline base64 candidates through the MCP media admission policy.
	const externalized = new Set(candidates.filter((image) => image.data === "" && isExternalizedMediaUrl(image.url)));
	const admitted = new Set(selectMcpMediaCandidates(candidates.filter((image) => !externalized.has(image))));
	const images = candidates.filter((image) => externalized.has(image) || admitted.has(image));

	const detailsRecord = asRecord(details) ?? asRecord(resultRecord?.details);
	const imageDetails = asRecord(detailsRecord?.image);
	return images.map((image) => ({
		data: image.data,
		mimeType: image.mimeType,
		url: isExternalizedMediaUrl(image.url) ? image.url : undefined,
		originalPath: typeof imageDetails?.originalPath === "string" ? imageDetails.originalPath : undefined,
		originalMimeType: typeof imageDetails?.originalMimeType === "string" ? imageDetails.originalMimeType : undefined,
		originalSizeBytes: asFiniteNumber(imageDetails?.originalSizeBytes),
		originalWidth: asFiniteNumber(imageDetails?.originalWidth),
		originalHeight: asFiniteNumber(imageDetails?.originalHeight),
		processedSizeBytes:
			asFiniteNumber(imageDetails?.processedSizeBytes) ??
			asFiniteNumber(image.sizeBytes) ??
			base64SizeBytes(image.data),
		processedWidth: asFiniteNumber(imageDetails?.processedWidth),
		processedHeight: asFiniteNumber(imageDetails?.processedHeight),
		wasResized: typeof imageDetails?.wasResized === "boolean" ? imageDetails.wasResized : undefined,
	}));
}

export function extractToolAudioPreviews(result: unknown, details: unknown): ToolAudioPreview[] {
	const resultRecord = asRecord(result);
	const detailsRecord = asRecord(details) ?? asRecord(resultRecord?.details);
	const sources = [
		Array.isArray(resultRecord?.content) ? resultRecord.content : [],
		Array.isArray(detailsRecord?.content) ? detailsRecord.content : [],
		Array.isArray(detailsRecord?.media) ? detailsRecord.media : [],
	].flat();
	const candidates = sources.flatMap((part) => {
		const record = asRecord(part);
		return record?.type === "audio" && typeof record.data === "string" && typeof record.mimeType === "string"
			? [{ data: record.data, mimeType: record.mimeType }]
			: [];
	});
	return selectMcpMediaCandidates(candidates.map((candidate) => ({ ...candidate, type: "audio" as const }))).map(
		({ data, mimeType }) => ({ data, mimeType }),
	);
}

export function extractToolMcpApp(result: unknown, details: unknown) {
	const resultRecord = asRecord(result);
	return readMcpAppAttachment(details ?? resultRecord?.details);
}

export function extractToolUiDetails(result: unknown, details: unknown): ToolCallUiDetails | undefined {
	const resultRecord = asRecord(result);
	const detailsRecord = asRecord(details) ?? asRecord(resultRecord?.details);
	if (!detailsRecord) return undefined;

	const diff = typeof detailsRecord.diff === "string" ? detailsRecord.diff : undefined;
	const firstChangedLine = asFiniteNumber(detailsRecord.firstChangedLine);
	const askUserQuestion = extractAskUserQuestion(detailsRecord);
	const knowledge = extractKnowledge(detailsRecord);
	const planReview = extractPlanReview(detailsRecord);
	// 检索结果按形状识别：有 activated / alreadyActive / totalDeferred 任一个即当作检索卡。
	// 原样透传，具体渲染交给检索卡自己解析（旧会话没有这份字段就退回通用结果块）。
	const toolSearch = extractToolSearchDetails(detailsRecord);
	const codemode = parseCodemodeDetails(detailsRecord);
	if (
		diff === undefined &&
		firstChangedLine === undefined &&
		askUserQuestion === undefined &&
		knowledge === undefined &&
		planReview === undefined &&
		toolSearch === undefined &&
		codemode === undefined
	)
		return undefined;

	return {
		...(diff !== undefined ? { diff } : {}),
		...(firstChangedLine !== undefined ? { firstChangedLine } : {}),
		...(askUserQuestion !== undefined ? { askUserQuestion } : {}),
		...(planReview !== undefined ? { planReview } : {}),
		...(knowledge !== undefined ? { knowledge } : {}),
		...(toolSearch !== undefined ? { toolSearch } : {}),
		...(codemode !== undefined ? { codemode } : {}),
	};
}

/**
 * `tool_search` 的 details 原样带过去：检索卡自己解析并做兼容。
 * 这里只判断「看起来像不像一次检索」，避免给每个工具结果都挂一个空对象。
 */
function extractToolSearchDetails(details: Record<string, unknown>): unknown {
	const looksLikeSearch =
		Array.isArray(details.activated) ||
		Array.isArray(details.alreadyActive) ||
		typeof details.totalDeferred === "number";
	return looksLikeSearch ? details : undefined;
}

/** 从知识库工具的 details 里识别结构（按字段形状判别工具种类）。 */
function extractKnowledge(details: Record<string, unknown>): KnowledgeToolUiDetails | undefined {
	if (Array.isArray(details.pages)) {
		const pages = details.pages
			.map((p) => asRecord(p))
			.filter((p): p is Record<string, unknown> => p !== undefined)
			.map((p) => ({
				id: typeof p.id === "string" ? p.id : "",
				absolutePath: typeof p.absolutePath === "string" ? p.absolutePath : "",
				title: typeof p.title === "string" ? p.title : "",
				summary: typeof p.summary === "string" ? p.summary : "",
				tags: Array.isArray(p.tags) ? p.tags.filter((t): t is string => typeof t === "string") : [],
			}));
		const count = asFiniteNumber(details.count) ?? pages.length;
		return { kind: "filter", count, pages };
	}
	if (Array.isArray(details.tags)) {
		const tags = details.tags
			.map((t) => asRecord(t))
			.filter((t): t is Record<string, unknown> => t !== undefined)
			.map((t) => ({
				tag: typeof t.tag === "string" ? t.tag : "",
				count: asFiniteNumber(t.count) ?? 0,
			}));
		return { kind: "tags", tags };
	}
	if (typeof details.action === "string" && typeof details.id === "string") {
		return {
			kind: "write",
			action: details.action,
			id: details.id,
			absolutePath: typeof details.absolutePath === "string" ? details.absolutePath : "",
			...(typeof details.movedFrom === "string" ? { movedFrom: details.movedFrom } : {}),
		};
	}
	return undefined;
}

/**
 * Parse card descriptors a tool emitted on its out-of-band `details.cards`.
 * Each is `{ type, key?, payload?, title?, icon? }`; `type` selects a plugin
 * card renderer host-side. Model-invisible — `details` never reaches the LLM.
 */
export function extractToolCards(result: unknown, details: unknown): CardDescriptor[] | undefined {
	const resultRecord = asRecord(result);
	const detailsRecord = asRecord(details) ?? asRecord(resultRecord?.details);
	const raw = detailsRecord?.cards;
	if (!Array.isArray(raw)) return undefined;
	const cards: CardDescriptor[] = [];
	for (const entry of raw) {
		const record = asRecord(entry);
		if (!record || typeof record.type !== "string" || record.type.length === 0) continue;
		cards.push({
			type: record.type,
			...(typeof record.key === "string" ? { key: record.key } : {}),
			...("payload" in record ? { payload: record.payload } : {}),
			...(typeof record.title === "string" ? { title: record.title } : {}),
			...(typeof record.icon === "string" ? { icon: record.icon } : {}),
		});
	}
	return cards.length > 0 ? cards : undefined;
}

/** exit_plan_mode 的 details（{decision, plan?}）→ 计划卡片上的审批结论。 */
function extractPlanReview(detailsRecord: Record<string, unknown>): PlanReviewResolution | undefined {
	const { decision, plan } = detailsRecord;
	if (decision !== "approve" && decision !== "revise" && decision !== "cancelled") return undefined;
	return { decision, ...(typeof plan === "string" ? { plan } : {}) };
}

/** ask_user_question 的 details（{cancelled, answers}）→ transcript 富视图用的 resolution。 */
function extractAskUserQuestion(detailsRecord: Record<string, unknown>): AskUserQuestionResolution | undefined {
	if (typeof detailsRecord.cancelled !== "boolean" || !Array.isArray(detailsRecord.answers)) return undefined;
	const answers = (detailsRecord.answers as Array<Record<string, unknown>>)
		.filter((a) => a && typeof a.question === "string" && Array.isArray(a.answers))
		.map((a) => ({
			question: a.question as string,
			answers: (a.answers as unknown[]).filter((x): x is string => typeof x === "string"),
		}));
	return { cancelled: detailsRecord.cancelled, answers };
}

/**
 * Convert a stored assistant message's content array into ContentBlock[].
 * Used for history loading only — tool_call blocks get status "success"
 * because history messages are already complete.
 */
/**
 * Block ids follow the live stream contract `<messageId>:<type>:<index in message>`,
 * so the same message projected from history and from events keeps its DOM rows.
 */
function historyBlockId(owner: HistoryBlockOwner, type: string, offset: number): string {
	return `${owner.id}:${type}:${owner.startIndex + offset}`;
}

interface HistoryBlockOwner {
	readonly id: string;
	readonly startIndex: number;
}

export function messageToBlocks(
	content: unknown,
	toolStatus: ToolCallBlock["status"] = "success",
	owner?: HistoryBlockOwner,
): ContentBlock[] {
	const blockId = (type: string, offset: number) => (owner ? historyBlockId(owner, type, offset) : nextId("blk"));
	if (typeof content === "string") {
		return content ? [{ type: "text", id: blockId("text", 0), text: content }] : [];
	}
	if (!Array.isArray(content)) return [];
	const blocks: ContentBlock[] = [];
	for (const part of content as Array<Record<string, unknown>>) {
		if (part.type === "text" && typeof part.text === "string") {
			blocks.push({ type: "text", id: blockId("text", blocks.length), text: part.text });
		} else if (part.type === "thinking" && typeof part.thinking === "string") {
			blocks.push({ type: "thinking", id: blockId("thinking", blocks.length), text: part.thinking });
		} else if (part.type === "toolCall" && typeof part.name === "string" && part.name !== "") {
			// Skip empty-name toolCall parts left behind by old provider parser bugs
			// (OpenAI-compat placeholder frames produced ghost {id:"", name:""} blocks
			// in some sessions). Showing them as unnamed tool blocks is meaningless
			// and confuses users.
			blocks.push({
				type: "tool_call",
				toolCallId: String(part.id ?? ""),
				toolName: String(part.name),
				args: (part.arguments as Record<string, unknown>) ?? {},
				status: toolStatus,
			});
		}
	}
	return blocks;
}

/**
 * 往历史回放的块列表里追加一条错误，连续同类的合并成一条并累加 repeated。
 *
 * 会话文件保留了自动重试期间每一次失败的 assistant message（见 coding-agent
 * retry-controller「keep in session for history」），直译就是重开会话后一次限流
 * 变成四五个一模一样的错误卡。live 链路那边由 runtime-core 的延迟发射解决，
 * 历史这条路只能在这里折叠。
 */
function pushHistoryError(
	ownerId: string,
	blocks: ContentBlock[],
	errorMessage: string,
	turnId?: string,
	details?: ChatErrorDetails,
): void {
	if (turnId) {
		const existing = blocks.find((block) => block.type === "error" && block.turnId === turnId);
		if (existing?.type === "error") {
			existing.text = errorMessage;
			if (details?.code) existing.kind = classifyChatError(errorMessage, details.code);
			if (details) existing.details = { ...existing.details, ...details };
			return;
		}
		// The durable assistant error message is projected before turn.failed and
		// cannot carry turnId in the shared Message contract. Bind the following
		// durable turn failure to that immediately preceding error instead of
		// counting the same provider failure twice on session restore.
		const pending = blocks.at(-1);
		if (pending?.type === "error" && pending.turnId === undefined && pending.text === errorMessage) {
			pending.turnId = turnId;
			if (details?.code) pending.kind = classifyChatError(errorMessage, details.code);
			if (details) pending.details = { ...pending.details, ...details };
			return;
		}
	}
	const kind = classifyChatError(errorMessage, details?.code);
	const last = blocks.at(-1);
	if (last?.type === "error" && last.kind === kind) {
		last.repeated = (last.repeated ?? 1) + 1;
		// 末次错误往往信息最全（例如带上了配额重置时间），以它为准。
		last.text = errorMessage;
		if (details) last.details = { ...last.details, ...details };
		return;
	}
	blocks.push({
		type: "error",
		id: `${ownerId}:error:${blocks.length}`,
		text: errorMessage,
		kind,
		...(turnId ? { turnId } : {}),
		...(details ? { details } : {}),
	});
}

interface DeferredHistoryError {
	readonly target: ConversationAgentMessageViewModel;
	readonly message: string;
	readonly details?: ChatErrorDetails;
}

/**
 * 历史里失败的 assistant 尝试先暂存：同一轮随后有正常结束的 assistant（自动重试成功、
 * 上下文溢出压缩后重试成功）就丢弃，与 live 链路 runtime-core 延迟发射的表现一致；
 * 到用户消息、持久化的 turn 失败或历史结尾仍未恢复，才落成错误卡。
 */
function createDeferredHistoryErrors() {
	let pending: DeferredHistoryError[] = [];
	return {
		defer(error: DeferredHistoryError): void {
			pending.push(error);
		},
		recover(): void {
			pending = [];
		},
		flush(): void {
			for (const { target, message, details } of pending) {
				pushHistoryError(target.id, target.blocks!, message, undefined, details);
				if (!target.text) target.text = message;
			}
			pending = [];
		},
	};
}

/**
 * Convert history messages (user, assistant, toolResult) into ChatMessages.
 * Tool results are merged into their corresponding tool_call blocks.
 */
export function historyToChat(
	history: Array<{
		role: string;
		content: unknown;
		timestamp?: number;
		toolCallId?: string;
		toolName?: string;
		isError?: boolean;
		errorMessage?: string;
		stopReason?: string;
		details?: unknown;
		provider?: string;
		model?: string;
		usage?: Usage;
	}>,
): ChatConversationItem[] {
	const messages: ChatConversationItem[] = [];
	const toolCallIndex = new Map<string, ToolCallBlock>();
	const historyErrors = createDeferredHistoryErrors();

	/** Get or create the current assistant message to accumulate blocks into. */
	function currentAssistant(): ConversationAgentMessageViewModel {
		const last = messages.at(-1);
		if (last?.kind === "agent") return last;
		const msg = createConversationAgentMessage({
			id: `hist-asst-${messages.length}`,
			text: "",
			blocks: [],
		});
		messages.push(msg);
		return msg;
	}

	for (const m of history) {
		if (m.role === "user") {
			historyErrors.flush();
			const text = extractText(m.content);
			const parsedUser = parseUserPrefixes(text);
			const legacyPromptRef: PromptResourceRef | undefined =
				parsedUser.skillName && parsedUser.skillType
					? { kind: parsedUser.skillType, name: parsedUser.skillName }
					: undefined;
			const userMsg = createConversationUserMessage({
				id: `hist-user-${messages.length}`,
				text,
				promptRef: legacyPromptRef,
				// Only absolute (panel/system) prefixes; hand-typed @text stays in body.
				// Exclude image-cache so system images/appshot don't become file badges.
				mentionedFiles: toMentionedFilesFromPrefixes(parsedUser.files),
				timestamp: m.timestamp,
			});
			messages.push(userMsg);
		} else if (m.role === "assistant") {
			if (m.stopReason !== "error" && m.stopReason !== "aborted") historyErrors.recover();
			// Merge consecutive assistant messages into one (same agent turn)
			const target = currentAssistant();
			if (target.timestamp === undefined) target.timestamp = m.timestamp;
			if (m.usage) target.usages = [...(target.usages ?? []), m.usage];
			const blocks = withRequestedAt(
				messageToBlocks(m.content, m.stopReason === "aborted" ? "cancelled" : "success", {
					id: target.id,
					startIndex: target.blocks!.length,
				}),
				m.timestamp,
			);
			for (const b of blocks) {
				if (b.type === "tool_call") toolCallIndex.set(b.toolCallId, b);
			}
			target.blocks!.push(...blocks);
			// Accumulate text
			const text = extractText(m.content);
			if (text) target.text = target.text ? `${target.text}\n${text}` : text;
			// Handle error messages (e.g. provider 404)
			if (m.stopReason === "error" && m.errorMessage) {
				historyErrors.defer({
					target,
					message: m.errorMessage,
					details: toChatErrorDetails({ details: m.details, provider: m.provider, modelId: m.model }),
				});
			}
		} else if (m.role === "toolResult" && m.toolCallId) {
			const block = toolCallIndex.get(String(m.toolCallId));
			if (block) {
				block.result = extractText(m.content);
				block.imagePreviews = extractToolImagePreviews(m.content, m.details);
				block.imagePreview = block.imagePreviews[0];
				block.audioPreviews = extractToolAudioPreviews(m.content, m.details);
				block.mcpApp = extractToolMcpApp(m.content, m.details);
				block.uiDetails = extractToolUiDetails(m.content, m.details);
				block.cards = extractToolCards(m.content, m.details);
				block.isError = m.isError === true;
				block.status = m.isError ? "error" : "success";
				block.endedAt = m.timestamp;
			}
		}
	}
	historyErrors.flush();
	return messages;
}

/**
 * Convert full history entries (including compaction boundaries) into ChatMessages.
 * Unlike historyToChat, this preserves the complete conversation across compactions.
 */
function* fullHistoryToChatGenerator(entries: HistoryEntry[]): Generator<void, ChatConversationItem[], void> {
	const messages: ChatConversationItem[] = [];
	const toolCallIndex = new Map<string, ToolCallBlock>();
	const historyErrors = createDeferredHistoryErrors();
	const turnSegments = new Map<string, number>();

	/** Automatic compaction recorded before its Turn's reply exists (Turn start), keyed by Turn. */
	const pendingCompactions = new Map<string, CompactionBlock[]>();

	/**
	 * 自动重试把失败的 Turn 当成新 Turn 重跑，每一次失败的尝试都会落盘。紧接在某个 Turn 失败之后
	 * 出现的那条回复就是它的重试：它接着失败的那条回复继续写，被它取代的失败折成它的重试次数。
	 */
	let failedTurnId: string | undefined;
	const retriedReplies = new Map<string, { readonly attempts: number; readonly startedAt?: number }>();

	function continueRetriedReply(reply: ConversationAgentMessageViewModel, turnId: string): void {
		const previous = retriedReplies.get(reply.id);
		retriedReplies.delete(reply.id);
		reply.blocks = reply.blocks.filter((block) => block.type !== "error");
		reply.text = reply.blocks.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");
		reply.id = conversationAssistantMessageId(turnId, turnSegments.get(turnId) ?? 0);
		reply.turnId = turnId;
		retriedReplies.set(reply.id, {
			attempts: (previous?.attempts ?? 0) + 1,
			startedAt: previous?.startedAt ?? reply.startedAt,
		});
	}

	/**
	 * Context shown to the user that was committed since the last message. It started the
	 * Turn of the next reply when that reply is new; a running reply only took it in.
	 */
	let pendingWakeReasons: ConversationWakeReason[] = [];

	function currentAssistant(turnId?: string): ConversationAgentMessageViewModel {
		const wakeReasons = pendingWakeReasons;
		pendingWakeReasons = [];
		const last = messages.at(-1);
		const stableId = turnId ? conversationAssistantMessageId(turnId, turnSegments.get(turnId) ?? 0) : undefined;
		if (last?.kind === "agent" && (!stableId || last.id === stableId)) return last;
		const pending = turnId ? pendingCompactions.get(turnId) : undefined;
		if (turnId) pendingCompactions.delete(turnId);
		const msg = createConversationAgentMessage({
			id: stableId ?? `hist-asst-${messages.length}`,
			...(turnId ? { turnId } : {}),
			text: "",
			blocks: pending ?? [],
			...(wakeReasons.length > 0 ? { wakeReasons } : {}),
		});
		messages.push(msg);
		return msg;
	}

	function assistantForDurableError(turnId: string, errorMessage: string): ConversationAgentMessageViewModel {
		const last = messages.at(-1);
		const matchingLegacyError =
			last?.kind === "agent" &&
			(last.turnId === last.id || last.turnId.startsWith("hist-asst-")) &&
			last.blocks.some(
				(block) => block.type === "error" && block.turnId === undefined && block.text === errorMessage,
			);
		if (!matchingLegacyError) return currentAssistant(turnId);
		last.id = conversationAssistantMessageId(turnId, turnSegments.get(turnId) ?? 0);
		last.turnId = turnId;
		return last;
	}

	/** Next user message follows a settings-assist model-only instruction. */
	let pendingSettingsAssistTabId: string | undefined;
	/** Next user message follows a Skill expansion marker. */
	let pendingPromptRef: PromptResourceRef | undefined;
	/** Next user message carries structured filesystem attachments. */
	let pendingAttachments: PromptAttachmentRef[] | undefined;
	/** Next user message carries browser screenshots captured from the built-in browser. */
	let pendingCaptures: ReturnType<typeof parseBrowserCaptureContext> = null;

	for (const entry of entries) {
		yield;
		const retriedTurnId = failedTurnId;
		if (entry.type !== "assistant_turn_timing") failedTurnId = undefined;
		if (entry.type === "compaction" && entry.turnId) {
			// Automatic compaction is a step of the reply whose Turn triggered it.
			const block: CompactionBlock = {
				type: "compaction",
				id: entry.entryId ?? `hist-compact-${messages.length}`,
				status: "success",
				summary: toCompactionDisplaySummary(entry.summary),
				tokensBefore: entry.tokensBefore,
			};
			const last = messages.at(-1);
			if (last?.kind === "agent" && last.turnId === entry.turnId) {
				last.blocks.push(block);
			} else {
				// Compaction at Turn start precedes the Turn's user message; the reply opens with it.
				pendingCompactions.set(entry.turnId, [...(pendingCompactions.get(entry.turnId) ?? []), block]);
			}
			continue;
		}

		if (entry.type === "compaction") {
			pendingSettingsAssistTabId = undefined;
			pendingPromptRef = undefined;
			pendingAttachments = undefined;
			pendingCaptures = null;
			messages.push({
				kind: "event",
				id: entry.entryId ?? `hist-compact-${messages.length}`,
				entryId: entry.entryId,
				event: {
					kind: "compaction",
					summary: toCompactionDisplaySummary(entry.summary),
					tokensBefore: entry.tokensBefore,
				},
				timestamp: new Date(entry.timestamp).getTime(),
			});
			continue;
		}

		if (entry.type === "custom_marker" && entry.customType === "settings_assist_instruction") {
			const details = entry.details;
			const tabId =
				details && typeof details === "object" && !Array.isArray(details) && "tabId" in details
					? details.tabId
					: undefined;
			pendingSettingsAssistTabId = typeof tabId === "string" ? tabId.trim() || "unknown" : "unknown";
			continue;
		}
		if (entry.type === "custom_marker" && entry.customType === BROWSER_CAPTURE_CONTEXT) {
			pendingCaptures = parseBrowserCaptureContext(entry.details);
			continue;
		}
		if (entry.type === "custom_marker") {
			if (entry.customType === PLUGIN_TURN_CUSTOM_TYPE) {
				const turn = asPluginConversationTurn(entry.details);
				if (turn) {
					const item: ChatConversationItem = {
						kind: "event",
						id: pluginTurnFeedItemId(turn),
						timestamp: turn.startedAt,
						event: { kind: "plugin-turn", turn },
					};
					const existingIndex = messages.findIndex((candidate) => candidate.id === item.id);
					if (existingIndex >= 0) messages[existingIndex] = item;
					else messages.push(item);
					continue;
				}
			}
			if (entry.displayText)
				pendingWakeReasons.push(readConversationWakeReason(entry.customType, entry.displayText));
			continue;
		}

		if (entry.type === "prompt_ref_marker") {
			pendingPromptRef = entry.promptRef;
			continue;
		}

		if (entry.type === "prompt_attachments_marker") {
			pendingAttachments = entry.attachments;
			continue;
		}

		if (entry.type === "assistant_turn_timing") {
			const { startedAt, endedAt, durationMs } = entry.timing;
			let patchedAssistant = false;
			for (let i = messages.length - 1; i >= 0; i--) {
				const message = messages[i];
				if (!patchedAssistant && message.kind === "agent") {
					// A retried reply spans every attempt, as it did live.
					const firstStartedAt = retriedReplies.get(message.id)?.startedAt;
					messages[i] = {
						...message,
						startedAt: firstStartedAt ?? startedAt,
						endedAt,
						durationSeconds: firstStartedAt === undefined ? durationMs / 1000 : (endedAt - firstStartedAt) / 1000,
					};
					patchedAssistant = true;
					continue;
				}
				// 用户消息无独立持久化时间戳，用本轮开始时间近似其发送时刻。
				if (message.kind === "user" && message.timestamp === undefined) {
					messages[i] = { ...message, timestamp: startedAt };
					break;
				}
			}
			continue;
		}

		if (entry.type === "tool_timing") {
			// Attach out-of-band timing to its matching tool_call block. UI-only;
			// never round-trips into LLM context (see ADR 0001).
			const block = toolCallIndex.get(entry.toolCallId);
			if (block) {
				block.startedAt = entry.startedAt;
				block.durationMs = entry.durationMs;
				block.phases = entry.phases.map((p) => ({ label: p.label, atMs: p.atMs }));
			}
			continue;
		}

		if (entry.type === "error") {
			historyErrors.flush();
			const target = entry.turnId ? assistantForDurableError(entry.turnId, entry.message) : currentAssistant();
			pushHistoryError(
				target.id,
				target.blocks!,
				entry.message,
				entry.turnId,
				toChatErrorDetails({
					code: entry.code,
					origin: entry.origin,
					retryable: entry.retryable,
					details: entry.details,
				}),
			);
			if (!target.text) target.text = entry.message;
			if (target.timestamp === undefined) target.timestamp = new Date(entry.timestamp).getTime();
			if (entry.turnId && target.turnId === entry.turnId) {
				failedTurnId = entry.turnId;
				const attempts = retriedReplies.get(target.id)?.attempts;
				const failure = target.blocks.find((block) => block.type === "error" && block.turnId === entry.turnId);
				if (attempts !== undefined && failure?.type === "error") failure.attempts = attempts;
			}
			continue;
		}

		const m = entry.message as {
			role: string;
			content: unknown;
			toolCallId?: string;
			toolName?: string;
			isError?: boolean;
			errorMessage?: string;
			stopReason?: string;
			details?: unknown;
			provider?: string;
			model?: string;
			usage?: Usage;
			timestamp?: number;
		};

		if (m.role === "user") {
			historyErrors.flush();
			pendingWakeReasons = [];
			if (entry.type === "message" && entry.turnId) {
				turnSegments.set(entry.turnId, (turnSegments.get(entry.turnId) ?? 0) + 1);
			}
			const text = extractText(m.content);
			const parsedUser = parseUserPrefixes(text);
			const legacyPromptRef: PromptResourceRef | undefined =
				parsedUser.skillName && parsedUser.skillType
					? { kind: parsedUser.skillType, name: parsedUser.skillName }
					: undefined;
			const entryId = entry.type === "message" ? entry.entryId : undefined;
			const parentId = entry.type === "message" ? entry.parentId : undefined;
			const branch = entry.type === "message" ? entry.branch : undefined;
			const userMsg = createConversationUserMessage({
				id: (entry.type === "message" ? entry.messageId : undefined) ?? entryId ?? `hist-user-${messages.length}`,
				entryId,
				...(entry.type === "message" && entry.turnId ? { turnId: entry.turnId } : {}),
				parentId,
				branch: branch ? { siblings: branch.siblings, index: branch.index } : undefined,
				text,
				promptRef: pendingPromptRef ?? legacyPromptRef,
				attachments: pendingAttachments,
				browserCaptures:
					pendingCaptures && pendingCaptures.messageId === (entry.type === "message" ? entry.messageId : undefined)
						? pendingCaptures.captures
						: undefined,
				timestamp: m.timestamp,
				// Only absolute (panel/system) prefixes; hand-typed @text stays in body.
				// Exclude image-cache so system images/appshot don't become file badges.
				mentionedFiles: toMentionedFilesFromPrefixes(parsedUser.files),
			});
			if (pendingSettingsAssistTabId) {
				userMsg.settingsAssistTabId = pendingSettingsAssistTabId;
				pendingSettingsAssistTabId = undefined;
			}
			pendingPromptRef = undefined;
			pendingAttachments = undefined;
			pendingCaptures = null;
			messages.push(userMsg);
		} else if (m.role === "assistant") {
			if (m.stopReason !== "error" && m.stopReason !== "aborted") historyErrors.recover();
			pendingSettingsAssistTabId = undefined;
			pendingPromptRef = undefined;
			pendingAttachments = undefined;
			pendingCaptures = null;
			const entryId = entry.type === "message" ? entry.entryId : undefined;
			const turnId = entry.type === "message" ? entry.turnId : undefined;
			const failedReply = messages.at(-1);
			if (retriedTurnId && turnId && turnId !== retriedTurnId && failedReply?.kind === "agent") {
				continueRetriedReply(failedReply, turnId);
			}
			const target = currentAssistant(turnId);
			if (m.usage) target.usages = [...(target.usages ?? []), m.usage];
			if (target.timestamp === undefined && m.timestamp !== undefined) target.timestamp = m.timestamp;
			// Prefer first assistant entry id for the merged bubble when not set yet.
			if (entryId && !target.entryId) {
				target.entryId = entryId;
				if (!turnId) target.id = entryId;
			}
			const blocks = withRequestedAt(
				messageToBlocks(m.content, m.stopReason === "aborted" ? "cancelled" : "success", {
					id: target.id,
					startIndex: target.blocks!.length,
				}),
				m.timestamp,
			);
			for (const b of blocks) {
				if (b.type === "tool_call") toolCallIndex.set(b.toolCallId, b);
			}
			target.blocks!.push(...blocks);
			const text = extractText(m.content);
			if (text) target.text = target.text ? `${target.text}\n${text}` : text;
			if (m.stopReason === "error" && m.errorMessage) {
				historyErrors.defer({
					target,
					message: m.errorMessage,
					details: toChatErrorDetails({ details: m.details, provider: m.provider, modelId: m.model }),
				});
			}
			// 回填本轮 user 消息实际使用的模型：从末尾向前找到第一条尚未标注 model 的 user 消息。
			if (m.provider && m.model) {
				for (let i = messages.length - 1; i >= 0; i--) {
					const message = messages[i];
					if (message.kind === "user" && message.model === undefined) {
						messages[i] = { ...message, model: { provider: m.provider, id: m.model } };
						break;
					}
				}
			}
		} else if (m.role === "toolResult" && m.toolCallId) {
			const block = toolCallIndex.get(String(m.toolCallId));
			if (block) {
				block.result = extractText(m.content);
				block.imagePreviews = extractToolImagePreviews(m.content, m.details);
				block.imagePreview = block.imagePreviews[0];
				block.audioPreviews = extractToolAudioPreviews(m.content, m.details);
				block.mcpApp = extractToolMcpApp(m.content, m.details);
				block.uiDetails = extractToolUiDetails(m.content, m.details);
				block.cards = extractToolCards(m.content, m.details);
				block.isError = m.isError === true;
				block.status = m.isError ? "error" : "success";
				block.endedAt = m.timestamp;
			}
		}
	}
	historyErrors.flush();
	// The running Turn may not have produced a reply yet; it opens with the compaction step.
	for (const turnId of pendingCompactions.keys()) currentAssistant(turnId);
	return messages;
}

/**
 * 映射结果对应的原始历史条目。
 *
 * 查看页与活动面板收到增量历史后需要把「新增条目」与「已有条目」放在一起重新投影：
 * 工具结果、耗时与压缩步骤只有和前面的工具调用/回复一起映射才不会丢。用 WeakMap 按
 * 返回值数组登记原始条目，不改变任何调用方的数据结构，也不会延长大数组的生命周期。
 */
const historyEntriesByChatItems = new WeakMap<readonly ChatConversationItem[], HistoryEntry[]>();

export function historyEntriesOfChatItems(items: readonly ChatConversationItem[]): HistoryEntry[] | undefined {
	return historyEntriesByChatItems.get(items);
}

function registerHistoryMapping(items: ChatConversationItem[], entries: HistoryEntry[]): ChatConversationItem[] {
	historyEntriesByChatItems.set(items, entries);
	return items;
}

/** 同步映射一份完整历史；调用方需自行确认它不会在渲染主线程上造成长任务。 */
export function fullHistoryToChat(entries: HistoryEntry[]): ChatConversationItem[] {
	const steps = fullHistoryToChatGenerator(entries);
	let next = steps.next();
	while (!next.done) next = steps.next();
	return registerHistoryMapping(next.value, entries);
}

/** 长历史映射的分片大小：每映射这么多条让出一次主线程。 */
const FULL_HISTORY_MAP_CHUNK = 400;
/** 单次连续映射的时间预算（毫秒）；条目越大越早让出，避免单个长任务卡住输入。 */
const FULL_HISTORY_MAP_BUDGET_MS = 12;

interface RendererYield {
	readonly yield: () => Promise<void>;
	readonly dispose: () => void;
}

/**
 * 让出渲染主线程。
 *
 * 不能用 requestAnimationFrame：窗口被遮挡或后台时它会被节流到秒级，上万条历史会被
 * 拖成几十秒都不显示；setTimeout(0) 在各类测试环境和渲染进程里都能可靠推进。
 */
function createRendererYield(): RendererYield {
	return {
		yield: () => new Promise((resolve) => setTimeout(resolve, 0)),
		dispose: () => undefined,
	};
}

/**
 * 分片把完整历史映射成消息。
 *
 * 上万条历史同步映射是一次几百毫秒到秒级的主线程长任务，期间点击、输入与滚动都会卡住。
 * 这里每映射一段就让出一次事件循环，让界面继续响应；结果与同步版逐条一致。
 */
export async function fullHistoryToChatAsync(entries: HistoryEntry[]): Promise<ChatConversationItem[]> {
	if (entries.length <= FULL_HISTORY_MAP_CHUNK) return fullHistoryToChat(entries);
	const steps = fullHistoryToChatGenerator(entries);
	const scheduler = createRendererYield();
	try {
		let next = steps.next();
		let processed = 0;
		let chunkStartedAt = typeof performance !== "undefined" ? performance.now() : 0;
		while (!next.done) {
			next = steps.next();
			processed += 1;
			const now = typeof performance !== "undefined" ? performance.now() : 0;
			if (processed % FULL_HISTORY_MAP_CHUNK === 0 || now - chunkStartedAt >= FULL_HISTORY_MAP_BUDGET_MS) {
				await scheduler.yield();
				chunkStartedAt = typeof performance !== "undefined" ? performance.now() : 0;
			}
		}
		return registerHistoryMapping(next.value, entries);
	} finally {
		scheduler.dispose();
	}
}

// ═══════════════════════════════════════════════════════════════════════════════
// Streaming state — module-level to survive React StrictMode double-invoke
// ═══════════════════════════════════════════════════════════════════════════════

export let currentUnsubscribe: (() => void) | null = null;
export function setCurrentUnsubscribe(fn: (() => void) | null): void {
	currentUnsubscribe = fn;
}

// 谁「拥有」全局唯一的聊天消息流（chatMessagesAtom）。
// 必须是模块级：生产路径只在 RootLayout 挂一份 useSessionManager，但打开过程中
// 仍可能有旧订阅尾事件；每份实例的 activeSessionRef 只记得「它自己最后打开的会话」，
// 代表不了用户当前看到的会话。
// openSession 一进入就置空，直到新会话真正接管；这段窗口里上一个会话仍在飞的事件
// （订阅拆除前的路由切换、已排期的 delta flush）就不会写进新会话的消息流。
let chatStreamOwner: string | null = null;
export function getChatStreamOwner(): string | null {
	return chatStreamOwner;
}
export function setChatStreamOwner(runtimeId: string | null): void {
	chatStreamOwner = runtimeId;
}

// 调用令牌：openSession 是一段串行 await，期间用户可能再次切换 session，
// 第二个 openSession 会在第一个尚未把 unsub 写入 currentUnsubscribe 时就完成
// 自己的 teardown（teardown 时 currentUnsubscribe 还是 null，什么都拆不掉），
// 然后两个 subscribe 都成功 → 后者覆盖前者，前者的 IPC 监听器永远泄漏。
// 每次进入 openSession 调用 bumpOpenSessionToken() 拿到自己的 token，在 await
// 完 subscribe() 后再校验一次 token，发现被超越就立刻 unsub 自己创建的订阅。
let openSessionToken = 0;
export function bumpOpenSessionToken(): number {
	return ++openSessionToken;
}
export function getOpenSessionToken(): number {
	return openSessionToken;
}

/**
 * 离开会话视图（例如进入新会话页）时释放当前会话的事件流：拆掉旧订阅、
 * 释放消息流归属，并作废尚未完成的 openSession。否则旧会话之后到达的事件
 * 或迟到的水合结果会把旧会话的上下文用量等状态写回新页面。
 */
export function releaseActiveSessionStream(): void {
	currentUnsubscribe?.();
	setCurrentUnsubscribe(null);
	setChatStreamOwner(null);
	bumpOpenSessionToken();
}

/** Monotonically increasing counter for unique message IDs. */
let idCounter = 0;
export function nextId(prefix: string): string {
	return `${prefix}-${++idCounter}-${Date.now()}`;
}

/** Per-session cache for turn stats (survives session switching). Key = sessionPath. */
export const turnStatsCache = new Map<string, { outputSpeed: number; durationSeconds: number }>();

/** Index of the assistant message that owns `toolCallId`, searching newest first. */
export function findToolCallMessageIndex(items: readonly ChatConversationItem[], toolCallId: string): number {
	for (let index = items.length - 1; index >= 0; index--) {
		const item = items[index];
		if (
			item.kind === "agent" &&
			item.blocks.some((block) => block.type === "tool_call" && block.toolCallId === toolCallId)
		)
			return index;
	}
	return -1;
}

/** Record tool.start on one assistant message; returns the same object when nothing changes. */
export function withToolCallStarted(
	message: ConversationAgentMessageViewModel,
	toolCallId: string,
	toolName: string,
	args: Record<string, unknown>,
	startedAt?: number,
): ConversationAgentMessageViewModel {
	const blocks = [...message.blocks];
	// The block usually exists already from the streamed assistant tool call.
	const existing = blocks.findIndex((b) => b.type === "tool_call" && b.toolCallId === toolCallId);
	if (existing !== -1) {
		const block = blocks[existing] as ToolCallBlock;
		const argsChanged = Object.keys(args).length > 0 && block.args !== args;
		const startedAtChanged = startedAt !== undefined && block.startedAt === undefined;
		if (!argsChanged && !startedAtChanged) return message;
		blocks[existing] = {
			...block,
			args: argsChanged ? args : block.args,
			startedAt: startedAtChanged ? startedAt : block.startedAt,
		};
		return { ...message, blocks };
	}
	blocks.push({
		type: "tool_call",
		toolCallId,
		toolName,
		args,
		status: "pending",
		startedAt,
	});
	return { ...message, blocks };
}

/** Record tool.end on one assistant message; returns the same object when the call is absent. */
export function withToolCallEnded(
	message: ConversationAgentMessageViewModel,
	toolCallId: string,
	result: unknown,
	isError: boolean,
	timing?: { startedAt: number; durationMs: number; phases: Array<{ label: string; atMs: number }> },
): ConversationAgentMessageViewModel {
	const blockIdx = message.blocks.findIndex((b) => b.type === "tool_call" && b.toolCallId === toolCallId);
	if (blockIdx === -1) return message;
	const imagePreviews = extractToolImagePreviews(result, undefined);
	const blocks = [...message.blocks];
	const block = blocks[blockIdx] as ToolCallBlock;
	blocks[blockIdx] = {
		...block,
		status: isError ? "error" : "success",
		result: extractResultText(result),
		imagePreview: imagePreviews[0],
		imagePreviews,
		audioPreviews: extractToolAudioPreviews(result, undefined),
		mcpApp: extractToolMcpApp(result, undefined),
		uiDetails: extractToolUiDetails(result, undefined),
		cards: extractToolCards(result, undefined),
		isError,
		startedAt: timing?.startedAt ?? block.startedAt,
		durationMs: timing?.durationMs ?? block.durationMs,
		phases: timing?.phases ?? block.phases,
		// Clear currentPhase — execution is over, the badge is no longer "live".
		currentPhase: undefined,
	};
	return { ...message, blocks };
}

/**
 * Record tool.phase on one assistant message: append a phase boundary and mark it
 * as the live "currentPhase" for header display. Both are out-of-band metadata —
 * never sent to the LLM.
 */
export function withToolCallPhase(
	message: ConversationAgentMessageViewModel,
	toolCallId: string,
	label: string,
	atMs: number,
): ConversationAgentMessageViewModel {
	const blockIdx = message.blocks.findIndex((b) => b.type === "tool_call" && b.toolCallId === toolCallId);
	if (blockIdx === -1) return message;
	const blocks = [...message.blocks];
	const block = blocks[blockIdx] as ToolCallBlock;
	blocks[blockIdx] = {
		...block,
		phases: [...(block.phases ?? []), { label, atMs }],
		currentPhase: label,
	};
	return { ...message, blocks };
}
