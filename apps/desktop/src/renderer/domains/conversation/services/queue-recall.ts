import type { RuntimeRecalledQueuedMessage } from "@astravia/runtime-core";
import { type ConversationUserMessageViewModel, userAuthoredText } from "@shared/conversation";
import { deriveAttachments, type InputSegment, parseInputSegments, segmentsToText } from "@shared/lib/input-tokens";
import { pathBasename } from "@shared/lib/utils";
import {
	type AppshotAttachment,
	type AttachedImage,
	appshotAttachmentAtom,
	attachedImagesAtom,
	browserCapturesAtom,
	conversationFeedAtom,
	focusInputRequestAtom,
	inputSegmentsAtom,
	inputValueAtom,
	type MentionedFile,
	mentionedFilesAtom,
	pendingMessageEditAtom,
	persistCurrentSessionInputDraft,
	persistSessionInputDraft,
	type SessionInputDraft,
	sessionInputDraftMapAtom,
} from "@shared/store/atoms";
import type { RecalledComposerDraft } from "@shared/store/message-queue-atoms";
import { getDefaultStore } from "jotai";
import {
	BROWSER_CAPTURE_CONTEXT,
	type BrowserCapture,
	parseBrowserCaptureContext,
} from "../../../../shared/browser-capture";
import { isUserImageFile, nextId } from "./chat-service";
import { dispatchConversationFeed } from "./conversation-feed-store";

type JotaiStore = ReturnType<typeof getDefaultStore>;

/** 当前输入框是否存在尚未发送的文本、附件或截图草稿。 */
export function composerHasDraft(store: JotaiStore = getDefaultStore()): boolean {
	return (
		store.get(inputValueAtom).trim().length > 0 ||
		store.get(attachedImagesAtom).length > 0 ||
		store.get(mentionedFilesAtom).length > 0 ||
		store.get(appshotAttachmentAtom) !== null ||
		store.get(browserCapturesAtom).length > 0
	);
}

/** 当前输入框内容指纹，用于判断异步撤回 IPC 期间用户是否修改了草稿。 */
export function composerDraftSnapshot(store: JotaiStore = getDefaultStore()): {
	readonly text: string;
	readonly segments: readonly InputSegment[];
	readonly attachedImages: readonly AttachedImage[];
	readonly mentionedFiles: readonly MentionedFile[];
	readonly appshot: AppshotAttachment | null;
	readonly browserCaptures: readonly BrowserCapture[];
} {
	return {
		text: store.get(inputValueAtom),
		segments: store.get(inputSegmentsAtom),
		attachedImages: store.get(attachedImagesAtom),
		mentionedFiles: store.get(mentionedFilesAtom),
		appshot: store.get(appshotAttachmentAtom),
		browserCaptures: store.get(browserCapturesAtom),
	};
}

export function composerDraftChangedSince(
	before: ReturnType<typeof composerDraftSnapshot>,
	store: JotaiStore = getDefaultStore(),
): boolean {
	return (
		store.get(inputValueAtom) !== before.text ||
		store.get(inputSegmentsAtom) !== before.segments ||
		store.get(attachedImagesAtom) !== before.attachedImages ||
		store.get(mentionedFilesAtom) !== before.mentionedFiles ||
		store.get(appshotAttachmentAtom) !== before.appshot ||
		store.get(browserCapturesAtom) !== before.browserCaptures
	);
}

export type { RecalledComposerDraft };

function matchesSkillRef(segment: InputSegment, ref: { readonly kind: string; readonly name: string }): boolean {
	return segment.kind === "skill" && ref.kind === "skill" && segment.name === ref.name;
}

function extractRecalledBrowserCaptures(recalled: RuntimeRecalledQueuedMessage): BrowserCapture[] {
	for (const record of recalled.context ?? []) {
		if (record.type !== BROWSER_CAPTURE_CONTEXT) continue;
		const parsed = parseBrowserCaptureContext(record.metadata);
		if (parsed) return parsed.captures.map((capture) => ({ ...capture }));
	}
	return [];
}

function toMentionedFiles(segments: readonly InputSegment[]): MentionedFile[] {
	return deriveAttachments(segments).map((attachment) => ({
		path: attachment.path,
		name: pathBasename(attachment.path),
		isDirectory: attachment.kind === "directory",
	}));
}

function buildSegmentsFromSnapshot(message: ConversationUserMessageViewModel): InputSegment[] {
	const base =
		message.inputSegments && message.inputSegments.length > 0
			? message.inputSegments.map((segment) => ({ ...segment }))
			: parseInputSegments(userAuthoredText(message.text)).segments;
	const restored: InputSegment[] = [...base];
	const ref = message.promptRef ?? null;
	if (ref && ref.kind === "skill" && !restored.some((segment) => matchesSkillRef(segment, ref))) {
		restored.unshift({ kind: "skill", name: ref.name });
	}
	const excluded = new Set<string>(
		restored.flatMap((segment) => (segment.kind === "file" || segment.kind === "image" ? [segment.path] : [])),
	);
	for (const capture of message.browserCaptures ?? []) excluded.add(capture.imagePath);
	if (message.appshot?.imagePath) excluded.add(message.appshot.imagePath);
	if (message.appshot?.textPath) excluded.add(message.appshot.textPath);

	for (const attachment of message.attachments ?? []) {
		if (excluded.has(attachment.path)) continue;
		excluded.add(attachment.path);
		restored.push(
			attachment.kind === "image" || isUserImageFile(attachment.path)
				? { kind: "image", path: attachment.path }
				: { kind: "file", path: attachment.path, isDirectory: attachment.kind === "directory" },
		);
	}
	return restored;
}

function buildSegmentsFromRecalled(
	recalled: RuntimeRecalledQueuedMessage,
	browserCaptures: readonly BrowserCapture[],
): InputSegment[] {
	const { segments, legacyRef } = parseInputSegments(userAuthoredText(recalled.text));
	const restored: InputSegment[] = [...segments];
	const ref = recalled.promptRef ?? legacyRef ?? null;
	if (ref && ref.kind === "skill" && !restored.some((segment) => matchesSkillRef(segment, ref))) {
		restored.unshift({ kind: "skill", name: ref.name });
	}
	const excluded = new Set<string>(
		restored.flatMap((segment) => (segment.kind === "file" || segment.kind === "image" ? [segment.path] : [])),
	);
	for (const capture of browserCaptures) excluded.add(capture.imagePath);

	for (const attachment of recalled.attachments ?? []) {
		if (excluded.has(attachment.path)) continue;
		excluded.add(attachment.path);
		restored.push(
			attachment.kind === "image" || isUserImageFile(attachment.path)
				? { kind: "image", path: attachment.path }
				: { kind: "file", path: attachment.path, isDirectory: attachment.kind === "directory" },
		);
	}
	return restored;
}

function toAttachedImages(
	images: ReadonlyArray<{ readonly data: string; readonly mimeType: string; readonly name?: string }> | undefined,
): AttachedImage[] {
	if (!images || images.length === 0) return [];
	return images.map((image, index) => ({
		id: nextId(`recalled-img-${index}`),
		data: image.data,
		mimeType: image.mimeType,
		name: image.name ?? `image-${index + 1}`,
	}));
}

/**
 * 从 kernel 原子撤回结果构建可还原的输入框草稿，并清理对应的排队前端快照。
 * 同会话内优先复用 conversationFeed.queuedUsers 中的富快照（保留 inputSegments/appshot），
 * 跨重启或外部入队则从 kernel 返回的 RuntimeRecalledQueuedMessage 完整重建。
 */
export function buildRecalledComposerDraft(
	runtimeId: string,
	recalled: RuntimeRecalledQueuedMessage,
	store: JotaiStore = getDefaultStore(),
): RecalledComposerDraft {
	const feed = store.get(conversationFeedAtom);
	const queuedSnapshot = recalled.messageId
		? feed.queuedUsers.find((user) => user.id === recalled.messageId)
		: undefined;

	if (recalled.messageId) {
		dispatchConversationFeed({ type: "user.discarded", runtimeId, id: recalled.messageId }, store);
	}

	let segments: InputSegment[];
	let attachedImages: AttachedImage[];
	let browserCaptures: BrowserCapture[];
	let appshot: AppshotAttachment | null;

	if (queuedSnapshot) {
		segments = buildSegmentsFromSnapshot(queuedSnapshot);
		attachedImages = toAttachedImages(queuedSnapshot.images);
		browserCaptures = queuedSnapshot.browserCaptures?.map((capture) => ({ ...capture })) ?? [];
		appshot = queuedSnapshot.appshot ? { ...queuedSnapshot.appshot } : null;
	} else {
		browserCaptures = extractRecalledBrowserCaptures(recalled);
		segments = buildSegmentsFromRecalled(recalled, browserCaptures);
		// PromptRequest.images 前段可能携带随 browserCaptures 编码的截图副本，
		// 仅还原超出截图数量或无截图时的独立内联附图，避免重复附带。
		const rawImages = recalled.images ?? [];
		const standaloneImages =
			browserCaptures.length > 0 && rawImages.length >= browserCaptures.length
				? rawImages.slice(browserCaptures.length)
				: rawImages;
		attachedImages = toAttachedImages(standaloneImages);
		appshot = null;
	}

	return {
		text: segmentsToText(segments),
		segments,
		attachedImages,
		mentionedFiles: toMentionedFiles(segments),
		appshot,
		browserCaptures,
	};
}

/** 将已构建好的撤回草稿写入当前活跃输入框并聚焦。 */
export function applyRecalledDraftToComposer(
	draft: RecalledComposerDraft,
	store: JotaiStore = getDefaultStore(),
): void {
	store.set(pendingMessageEditAtom, null);
	store.set(inputSegmentsAtom, draft.segments);
	store.set(inputValueAtom, draft.text);
	store.set(attachedImagesAtom, draft.attachedImages);
	store.set(mentionedFilesAtom, draft.mentionedFiles);
	store.set(appshotAttachmentAtom, draft.appshot);
	store.set(browserCapturesAtom, draft.browserCaptures);
	if (store === getDefaultStore()) {
		persistCurrentSessionInputDraft();
	}
	store.set(focusInputRequestAtom, (previous) => previous + 1);
}

/** 撤回 IPC 返回前已切走会话时，将撤回内容保存到原会话的草稿桶，切回后仍可编辑。 */
export function saveRecalledDraftToSession(
	draftKey: string,
	draft: RecalledComposerDraft,
	store: JotaiStore = getDefaultStore(),
): void {
	if (!draftKey) return;
	const sessionDraft: SessionInputDraft = {
		text: draft.text,
		segments: draft.segments.slice(),
		appshot: draft.appshot,
		captures: draft.browserCaptures,
		attachedImages: draft.attachedImages.slice(),
	};
	if (store === getDefaultStore()) {
		persistSessionInputDraft(draftKey, sessionDraft);
		return;
	}
	const prev = store.get(sessionInputDraftMapAtom);
	store.set(sessionInputDraftMapAtom, { ...prev, [draftKey]: sessionDraft });
}

/** 一步完成构建并写回当前输入框（适用于无竞态路径）。 */
export function restoreRecalledQueuedMessageToComposer(
	runtimeId: string,
	recalled: RuntimeRecalledQueuedMessage,
	store: JotaiStore = getDefaultStore(),
): void {
	applyRecalledDraftToComposer(buildRecalledComposerDraft(runtimeId, recalled, store), store);
}
