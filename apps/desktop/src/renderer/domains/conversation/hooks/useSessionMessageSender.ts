import type { PromptAttachmentRef, PromptRequest } from "@astravia/runtime-core";
import type { PluginPromptContext } from "@astravia-org/plugin-sdk";
import { waitForPluginHostFirstReady } from "@domains/plugins/runtime/plugin-events";
import { useProjectActions } from "@domains/project/hooks/useProjects";
import type { PersistedImageResult } from "@preload/api";
import {
	ATTACHMENT_ONLY_PROMPT_TEXT,
	type ConversationUserMessageViewModel,
	createConversationUserMessage,
} from "@shared/conversation";
import { i18n } from "@shared/i18n";
import {
	BUILTIN_KNOWLEDGE_RETRIEVAL_ACTION_ID,
	recordInputActionsUsed,
	recordInputContextUsed,
} from "@shared/lib/app-monitor-events";
import { loadBrowserCaptureImages } from "@shared/lib/browser-capture-input";
import { deriveAttachments, deriveSkillNames, prepareInputPrompt, toTokenPath } from "@shared/lib/input-tokens";
import { perfSendComplete, perfSendMark } from "@shared/lib/perf-send";
import {
	activeInputActionIdsAtom,
	activeInputDraftKeyAtom,
	activeSessionAtom,
	activeSessionStreamingAtom,
	appshotAttachmentAtom,
	attachedImagesAtom,
	batchProjectsAtom,
	browserCapturesAtom,
	chatMessagesAtom,
	conversationBucketCwd,
	defaultConversationCwdAtom,
	inputSegmentsAtom,
	inputValueAtom,
	isStreamingAtom,
	knowledgeRetrievalActiveAtom,
	mentionedFilesAtom,
	modelSupportsImagesAtom,
	pendingMessageEditAtom,
	pendingSessionCreationAtom,
	pendingSessionOpenAtom,
	pendingSessionSendAtom,
	persistCurrentSessionInputDraft,
	pluginInputActionsAtom,
	promptAttachmentAtom,
	promptSuggestionsAtom,
	pushSessionInputHistory,
	reasoningByModelAtom,
	recordSentInputAndClearDraft,
	retryProgressAtom,
	type SendMessageOptions,
	type SendMessageResult,
	selectedModelAtom,
	showToast,
} from "@shared/store/atoms";
import { getDefaultStore, useAtom, useAtomValue, useSetAtom } from "jotai";
import { useCallback, useRef } from "react";
import { buildBrowserCaptureContext } from "../../../../shared/browser-capture";
import { fullHistoryToChat, isUserImageFile, nextId, toChatErrorDetails } from "../services/chat-service";
import { claimUnboundConversationFeed, dispatchConversationFeed } from "../services/conversation-feed-store";
import { planFailedResendRollback } from "../services/failed-resend-rollback";
import { applyDraftPlanMode } from "../services/plan-mode-draft";
import { getSessionRuntimeWhenReady } from "../services/session-runtime-readiness";
import {
	restoreStagedNewSessionSend,
	restoreStagedPendingSessionSend,
	stagePendingSessionSend,
	takeStagedPendingSessionSend,
} from "../services/staged-new-session-send";
import { resolvePendingMessageEdit } from "./pending-message-edit";

interface SessionMessageSenderOptions {
	bumpSuggestionToken: (runtimeId: string) => void;
}

export interface SessionMessageSender {
	sendMessage: (overrideText?: string, options?: SendMessageOptions) => Promise<SendMessageResult | undefined>;
	abortMessage: () => Promise<void>;
	sendQueuedNow: (runtimeId: string, id: string) => Promise<void>;
}

function modelKeyToParts(key: string | null | undefined): { provider: string; id: string } | undefined {
	if (!key) return undefined;
	const separator = key.indexOf("/");
	if (separator <= 0) return undefined;
	return { provider: key.slice(0, separator), id: key.slice(separator + 1) };
}

export function useSessionMessageSender({ bumpSuggestionToken }: SessionMessageSenderOptions): SessionMessageSender {
	const activeSession = useAtomValue(activeSessionAtom);
	const [attachedImages, setAttachedImages] = useAtom(attachedImagesAtom);
	const [mentionedFiles, setMentionedFiles] = useAtom(mentionedFilesAtom);
	const appshotAttachment = useAtomValue(appshotAttachmentAtom);
	const [selectedModel] = useAtom(selectedModelAtom);
	const batchProjects = useAtomValue(batchProjectsAtom);
	const defaultConversationCwd = useAtomValue(defaultConversationCwdAtom);
	const setActiveSessionStreaming = useSetAtom(activeSessionStreamingAtom);
	const setPromptSuggestions = useSetAtom(promptSuggestionsAtom);
	const setRetryProgress = useSetAtom(retryProgressAtom);
	const { loadSessions, ensureLocalSession } = useProjectActions();

	const attachedImagesRef = useRef(attachedImages);
	attachedImagesRef.current = attachedImages;
	const mentionedFilesRef = useRef(mentionedFiles);
	mentionedFilesRef.current = mentionedFiles;
	const appshotRef = useRef(appshotAttachment);
	appshotRef.current = appshotAttachment;
	const selectedModelRef = useRef(selectedModel);
	selectedModelRef.current = selectedModel;
	const batchProjectsRef = useRef(batchProjects);
	batchProjectsRef.current = batchProjects;
	const defaultConversationCwdRef = useRef(defaultConversationCwd);
	defaultConversationCwdRef.current = defaultConversationCwd;
	const preparingCaptureSends = useRef(new Map<string, Promise<void>>());

	const sendMessage = useCallback(
		async (overrideText?: string, options?: SendMessageOptions): Promise<SendMessageResult | undefined> => {
			const interactionId = options?.interactionId;
			let stagedInput = options?.stagedInput;
			// 目标会话读共享 atom（store 直读，不走 React 闭包）：openSession 同步写入
			// activeSessionAtom，同一 tick 内「创建会话+发送」的组合仍读得到新值。不能读
			// 实例级 activeSessionRef。生产路径只在 RootLayout 挂一份 useSessionManager，
			// 但 pluginSendMessageRef 仍可能被测试或其它挂载点改写；该实例的 ref 记的是
			// 「它自己最后打开的会话」，与用户当前激活会话可能相差很久：插件派活曾因此
			// 落进另一个 workspace 的陈年会话。
			const store = getDefaultStore();
			const transitionPending =
				store.get(pendingSessionOpenAtom) !== null || store.get(pendingSessionCreationAtom) !== null;
			let session = store.get(activeSessionAtom);
			if (transitionPending && !stagedInput) {
				const deferredInteractionId = interactionId ?? `pending-send-${Date.now()}`;
				stagedInput = stagePendingSessionSend(overrideText, deferredInteractionId) ?? undefined;
				if (!stagedInput) return;
				const stagedMessageId = stagedInput.optimisticMessage.id;
				session = await getSessionRuntimeWhenReady();
				const acceptedInput = takeStagedPendingSessionSend(stagedMessageId);
				if (!acceptedInput) return;
				stagedInput = acceptedInput;
				if (!session) {
					restoreStagedPendingSessionSend(stagedInput);
					return;
				}
			}
			// 不订阅输入 atom；调用时读取还能覆盖“先写草稿、同一流程立即发送”的场景。
			const inputValue = stagedInput?.rawText ?? store.get(inputValueAtom);
			const inputSegments = stagedInput?.inputSegments ?? store.get(inputSegmentsAtom);
			const attachedImages = stagedInput?.attachedImages ?? attachedImagesRef.current;
			const mentionedFiles = stagedInput?.mentionedFiles ?? mentionedFilesRef.current;
			const appshot = stagedInput ? stagedInput.appshot : appshotRef.current;
			const browserCaptures = stagedInput?.browserCaptures ?? store.get(browserCapturesAtom);
			const selectedModel = stagedInput ? stagedInput.selectedModel : selectedModelRef.current;
			// 图片能力必须和 selectedModel 出自同一快照：暂存期间切换模型不能改变这条消息的载荷。
			const modelSupportsImages = stagedInput?.modelSupportsImages ?? store.get(modelSupportsImagesAtom);
			const sendDraftKey = store.get(activeInputDraftKeyAtom);
			// overrideText：来自输入预测建议（点击 bubble / 空输入回车按 placeholder 发送），
			// 作为独立 prompt 直发，不带技能 / @文件前缀，也不消费当前草稿与附图。
			const override = typeof overrideText === "string" ? overrideText.trim() : "";
			const hasOverride = stagedInput?.hasOverride ?? override.length > 0;
			if (
				!session?.runtimeId ||
				(!hasOverride &&
					!inputValue.trim() &&
					attachedImages.length === 0 &&
					mentionedFiles.length === 0 &&
					!appshot &&
					browserCaptures.length === 0)
			) {
				return;
			}
			// 发出新 prompt：清空该会话的输入预测，并作废仍在飞的生成（过期判定）。
			// 插件静默发送不动用户正在看的预测。
			if (options?.source !== "plugin") {
				bumpSuggestionToken(session.runtimeId);
				setPromptSuggestions((prev) => {
					if (!(session.runtimeId in prev)) return prev;
					const next = { ...prev };
					delete next[session.runtimeId];
					return next;
				});
			}
			const captureSendKey = !hasOverride && browserCaptures.length ? session.runtimeId : null;
			if (stagedInput && options?.stagedInputOrigin === "new-session") {
				stagedInput = { ...stagedInput, draftKey: session.sessionPath };
			}
			const previousPreparation = captureSendKey ? preparingCaptureSends.current.get(captureSendKey) : undefined;
			if (previousPreparation && !stagedInput) return;
			let finishPreparation: (() => void) | undefined;
			const preparation = captureSendKey
				? new Promise<void>((resolve) => {
						finishPreparation = resolve;
					})
				: null;
			if (captureSendKey && preparation) preparingCaptureSends.current.set(captureSendKey, preparation);
			const releaseCapturePreparation = () => {
				finishPreparation?.();
				if (captureSendKey && preparingCaptureSends.current.get(captureSendKey) === preparation) {
					preparingCaptureSends.current.delete(captureSendKey);
				}
			};
			if (previousPreparation && stagedInput) {
				await previousPreparation;
				if (store.get(activeSessionAtom)?.runtimeId !== session.runtimeId) {
					restoreStagedPendingSessionSend(stagedInput);
					return;
				}
			}
			let captureImages: Awaited<ReturnType<typeof loadBrowserCaptureImages>> = [];
			if (!hasOverride && browserCaptures.length && modelSupportsImages) {
				try {
					captureImages = await loadBrowserCaptureImages(browserCaptures);
				} catch (error) {
					releaseCapturePreparation();
					showToast({
						variant: "error",
						message: i18n.t(
							error instanceof Error && error.message === "BROWSER_CAPTURE_BUDGET"
								? "chat:browserCapture.budget"
								: "chat:browserCapture.failed",
						),
					});
					if (stagedInput) {
						if (
							options?.stagedInputOrigin === "new-session" &&
							store.get(activeSessionAtom)?.runtimeId === session.runtimeId
						) {
							restoreStagedNewSessionSend(stagedInput);
							if (store.get(pendingSessionSendAtom)?.messageId === stagedInput.optimisticMessage.id) {
								store.set(pendingSessionSendAtom, null);
							}
							setActiveSessionStreaming(false);
							setRetryProgress(null);
						} else {
							restoreStagedPendingSessionSend(stagedInput);
						}
					}
					return;
				}
			}
			if (captureSendKey && store.get(activeSessionAtom)?.runtimeId !== session.runtimeId) {
				if (stagedInput) restoreStagedPendingSessionSend(stagedInput);
				releaseCapturePreparation();
				return;
			}
			perfSendMark("sender-enter", interactionId);
			claimUnboundConversationFeed(session.runtimeId);
			const rawText = stagedInput?.rawText ?? (hasOverride ? override : inputValue.trim());
			const preparedInput = prepareInputPrompt(rawText, hasOverride ? undefined : inputSegments);
			const images = !hasOverride && attachedImages.length > 0 ? attachedImages : undefined;
			// 把附图落盘到会话图片缓存，改用 @路径 引用而非把 base64 塞进上下文：
			// 视觉模型经 Read 工具即可看到图，不支持视觉的模型也能用工具对图做 OCR/改图等。
			let imagePaths: string[] = [];
			let persistedImages: PersistedImageResult[] = [];
			if (images) {
				try {
					persistedImages = await window.astravia.dialog.persistImages(
						session.runtimeId,
						images.map((img) => ({ id: img.id, data: img.data, mimeType: img.mimeType })),
					);
					imagePaths = persistedImages.map((image) => image.path);
				} catch (err) {
					console.error("[useSessionManager.sendMessage] persistImages failed:", err);
				}
			}
			if (captureSendKey) {
				// 读图与附图落盘期间用户又改了输入：别把新内容当成这条截图消息发出去。
				// 必须先于清理草稿判定，否则用户新加的图片会被下面的 setAttachedImages([]) 抹掉。
				if (
					!stagedInput &&
					(store.get(inputValueAtom) !== inputValue ||
						store.get(inputSegmentsAtom) !== inputSegments ||
						store.get(attachedImagesAtom) !== attachedImages ||
						store.get(mentionedFilesAtom) !== mentionedFiles ||
						store.get(appshotAttachmentAtom) !== appshot ||
						store.get(browserCapturesAtom) !== browserCaptures)
				) {
					releaseCapturePreparation();
					return;
				}
			}
			const attachmentsByPath = new Map<string, PromptAttachmentRef>();
			if (!hasOverride) {
				for (const attachment of deriveAttachments(preparedInput.segments)) {
					attachmentsByPath.set(toTokenPath(attachment.path), attachment);
				}
				for (const file of mentionedFiles) {
					const key = toTokenPath(file.path);
					if (attachmentsByPath.has(key)) continue;
					attachmentsByPath.set(key, {
						kind: file.isDirectory ? "directory" : isUserImageFile(file.path) ? "image" : "file",
						path: file.path,
					});
				}
				if (appshot?.imagePath) {
					attachmentsByPath.set(toTokenPath(appshot.imagePath), { kind: "image", path: appshot.imagePath });
				}
				if (appshot?.textPath) {
					attachmentsByPath.set(toTokenPath(appshot.textPath), { kind: "file", path: appshot.textPath });
				}
				for (const path of imagePaths) {
					attachmentsByPath.set(toTokenPath(path), { kind: "image", path });
				}
			}
			for (const capture of hasOverride ? [] : browserCaptures)
				attachmentsByPath.set(toTokenPath(capture.imagePath), { kind: "image", path: capture.imagePath });
			const attachments = [...attachmentsByPath.values()];
			const text = hasOverride ? rawText : preparedInput.text;
			if (stagedInput) {
				// The staged bubble is already on screen; it gains the final attachment references.
				dispatchConversationFeed({
					type: "user.updated",
					runtimeId: session.runtimeId,
					id: stagedInput.optimisticMessage.id,
					patch: { attachments, ...(imagePaths.length > 0 ? { images: undefined } : {}) },
				});
			}
			recordInputContextUsed({
				files: hasOverride ? [] : mentionedFiles,
				images: hasOverride ? [] : persistedImages,
			});
			// 行内 skill 是软引用，不进 promptRef，但调用次数仍要计入 app-monitor
			// （命令面板按使用频次排序依赖这份统计）。每个被引用的 skill 记一次。
			if (!hasOverride) {
				for (const name of deriveSkillNames(preparedInput.segments)) {
					recordInputContextUsed({ promptRef: { kind: "skill", name } });
				}
			}
			if (!hasOverride) {
				// 普通发送清理当前草稿；提前上屏的新会话首条只补记历史。
				perfSendMark("clear-draft-start", interactionId);
				if (stagedInput) {
					// 用户可能已在 Runtime 创建期间输入下一条消息。首条只补记历史，
					// 不得清掉当前编辑器中后来产生的新草稿与附件。
					pushSessionInputHistory(getDefaultStore().get(activeInputDraftKeyAtom), rawText);
				} else {
					recordSentInputAndClearDraft(rawText);
					setAttachedImages([]);
					setMentionedFiles([]);
				}
				perfSendMark("clear-draft-end", interactionId);
			}
			// 最后一条用户消息重编辑：提交时先中止当前生成，再删除旧消息及其回复子树；
			// 随后的正常 prompt 从原 parent 继续，因此不会创建会话内分支。
			// 先校验编辑态是否仍指向当前会话的最后一条用户消息：切会话或消息被替换 / 删除后
			// 残留的 entryId 会让这次发送误删上一轮问答，甚至因替换失败而把新消息吞掉。
			const rawPendingEdit = store.get(pendingMessageEditAtom);
			const pendingEdit = resolvePendingMessageEdit(store.get(chatMessagesAtom), rawPendingEdit);
			if (rawPendingEdit && !pendingEdit) store.set(pendingMessageEditAtom, null);
			if (pendingEdit) {
				if (store.get(isStreamingAtom)) {
					await new Promise<void>((resolve) => {
						let settled = false;
						let unsubscribe: () => void = () => {};
						const finish = (): void => {
							if (settled) return;
							settled = true;
							unsubscribe();
							clearTimeout(timer);
							resolve();
						};
						const timer = setTimeout(finish, 8000);
						unsubscribe = window.astravia.session.onRunningChanged((p) => {
							if (p.sessionId === session.runtimeId && p.running === false) finish();
						});
						if (!store.get(isStreamingAtom)) {
							finish();
							return;
						}
						void window.astravia.session.abort(session.runtimeId).catch((err) => {
							console.error("[useSessionManager.sendMessage] abort before edit failed:", err);
						});
					});
				}
				try {
					if (pendingEdit.mode === "branch") {
						// 更早的一条：从它之前长出一条新分支，原消息及其之后的内容留在旧分支上。
						await window.astravia.session.navigateForEdit(session.runtimeId, pendingEdit.entryId);
					} else {
						// 中止刚结束时 runtime 偶发还在收尾，替换会撞上一次瞬时拒绝；
						// 这类失败对用户毫无信息量，重试即可，不必让他看到一条「连接失败」。
						await replaceLastUserMessageWithRetry(session.runtimeId, pendingEdit.entryId);
					}
					const history = await window.astravia.session.getFullHistory(session.runtimeId);
					dispatchConversationFeed({ type: "feed.replaced", items: fullHistoryToChat(history) });
					store.set(pendingMessageEditAtom, null);
				} catch (err) {
					const message = err instanceof Error ? err.message : String(err);
					console.error("[useSessionManager.sendMessage] rewinding to the edited message failed:", err);
					// 替换失败时把文字退回输入框，并结束编辑态：留着编辑态的话，用户下一次
					// 发送会再次尝试替换同一条消息——失败了继续失败，成功则删掉别的轮次，
					// 而输入框里的新内容永远发不出去。
					store.set(pendingMessageEditAtom, null);
					if (!hasOverride) {
						store.set(inputValueAtom, rawText);
						store.set(inputSegmentsAtom, [...preparedInput.segments]);
					}
					dispatchConversationFeed({
						type: "error.appended",
						runtimeId: session.runtimeId,
						message: `编辑未能应用：${message}。文字已退回输入框，可作为新消息发送。`,
						timestamp: Date.now(),
					});
					return;
				}
			}

			// streaming 期间发送 = 排队等下一轮：跳过「用户气泡 / 清产物列表 / 乐观侧边栏 /
			// 清 todo」这些开启新一轮才该有的副作用，仅在下方组装好 promptReq 快照后入队。
			// （输入框已在上方清空，符合「入队后清空输入框」语义。）
			const streaming = pendingEdit ? false : getDefaultStore().get(isStreamingAtom);
			const createUserSnapshot = (id: string): ConversationUserMessageViewModel => {
				if (stagedInput) {
					return {
						...stagedInput.optimisticMessage,
						id,
						attachments,
						...(imagePaths.length > 0 ? { images: undefined } : {}),
					};
				}
				const userMessage = createConversationUserMessage({
					id,
					deliveryPhase: "pending",
					text,
					...(hasOverride ? {} : { inputSegments: preparedInput.segments }),
					timestamp: Date.now(),
					model: modelKeyToParts(selectedModel),
					attachments,
				});
				// Base64 preview only when persistence failed; structured image paths
				// are otherwise the canonical source for optimistic and restored UI.
				if (images && imagePaths.length === 0) {
					userMessage.images = images.map((image) => ({
						data: image.data,
						mimeType: image.mimeType,
						name: image.name,
					}));
				}
				if (appshot) userMessage.appshot = appshot;
				if (!hasOverride) userMessage.browserCaptures = browserCaptures;
				userMessage.mentionedFiles = mentionedFiles.slice();
				const settingsAssistTabId = options?.settingsAssistTabId?.trim();
				if (settingsAssistTabId) userMessage.settingsAssistTabId = settingsAssistTabId;
				return userMessage;
			};
			let optimisticUserMsgId: string | undefined;
			if (!streaming && stagedInput) {
				optimisticUserMsgId = stagedInput.optimisticMessage.id;
			} else if (!streaming) {
				// 失败重发去重：上一轮在 prompt 前置阶段就失败、什么都没产出，
				// 且本次原样重发时，先 replaceLastUserMessage 回退再发，避免 jsonl 双份
				// user 记录、也避免下一轮模型上下文里出现两条相同消息。
				// 判据见 planFailedResendRollback——后端是硬删子树，收不紧会连带销毁
				// 「跑了很久才失败」那一轮的全部产出。
				if (!pendingEdit) {
					const messages = store.get(chatMessagesAtom);
					const rollback = planFailedResendRollback(messages, text);
					if (rollback) {
						try {
							await window.astravia.session.replaceLastUserMessage(session.runtimeId, rollback.entryId);
							const fromId = messages[rollback.truncateFrom]?.id;
							if (fromId) {
								dispatchConversationFeed({ type: "items.truncated", runtimeId: session.runtimeId, fromId });
							}
						} catch (err) {
							// 回退失败就按普通追加发送；宁可重复也不丢消息。
							console.warn("[useSessionManager.sendMessage] resend dedupe failed:", err);
						}
					}
				}
				const userMsg = createUserSnapshot(nextId("user"));
				perfSendMark("optimistic-append", interactionId);
				dispatchConversationFeed({ type: "user.sent", runtimeId: session.runtimeId, message: userMsg });
				optimisticUserMsgId = userMsg.id;
			}

			// Optimistically expose this session in the sidebar before the disk file
			// has been flushed (SessionManager only writes after the assistant's
			// first message). Use the user's prompt prefix as a temporary label;
			// auto-title or the next loadSessions will overwrite as appropriate.
			const sp = session.sessionPath;
			if (!streaming && sp) {
				// 「对话」session 的 cwd 是默认项目根下的 per-session 子目录，
				// 但侧边栏 sessionsMap / 默认列表都挂在项目根 bucket 上。乐观行必须落到根
				// bucket，否则既不在「会话」列表显示，auto-title 的 applyLocalRename(root,…)
				// 也会因 bucket 不匹配而落空，导致改名要等下一次磁盘刷新才生效。
				const bucketCwd = conversationBucketCwd(session.cwd, defaultConversationCwdRef.current);
				ensureLocalSession(bucketCwd, {
					id: session.runtimeId,
					path: sp,
					cwd: session.cwd,
					firstMessage: text.slice(0, 80) || i18n.t("chat:session.emptyMessageLabel"),
					modifiedAt: Date.now(),
				});
			}

			// 检查当前 session 是否归属一个 paused 的 batch-task 子任务。命中则改走
			// resume 路径（入队首，由调度器按并发数放行），跳过 session.prompt。
			let pausedBatch: { projectId: string; taskId: string } | undefined;
			for (const p of batchProjectsRef.current) {
				const matched = p.tasks.find((t) => t.sessionId === session.runtimeId && t.status === "paused");
				if (matched) {
					pausedBatch = { projectId: p.id, taskId: matched.id };
					break;
				}
			}

			if (pausedBatch) {
				if (!hasOverride && browserCaptures.length > 0) {
					// 批量恢复接口只收文本，截图无法安全带入：宁可报错也不静默丢掉。
					const message = i18n.t("chat:browserCapture.failed");
					showToast({ variant: "error", message });
					releaseCapturePreparation();
					if (stagedInput) {
						restoreStagedPendingSessionSend(stagedInput);
					} else {
						if (store.get(inputValueAtom).length === 0 && store.get(browserCapturesAtom).length === 0) {
							store.set(inputSegmentsAtom, inputSegments.slice());
							store.set(inputValueAtom, inputValue);
							setAttachedImages(attachedImages);
							setMentionedFiles(mentionedFiles);
							store.set(appshotAttachmentAtom, appshot);
							store.set(browserCapturesAtom, browserCaptures);
							persistCurrentSessionInputDraft();
						}
						if (optimisticUserMsgId) {
							dispatchConversationFeed({
								type: "user.failed",
								runtimeId: session.runtimeId,
								id: optimisticUserMsgId,
							});
						}
					}
					return { status: "failed", error: { message } };
				}
				try {
					// The batch resume contract still accepts text only. Preserve attachment
					// behavior there through the legacy prefix format until that API is migrated.
					const legacyText = attachments.length
						? `${attachments.map((attachment) => `@${attachment.path}`).join("\n")}\n${text}`
						: text;
					await window.astravia.batchTasks.resumeTaskWithText(
						pausedBatch.projectId,
						pausedBatch.taskId,
						legacyText,
					);
					// The resumed Turn appends this text under its own message id; the bubble
					// is shown again from that durable message instead of being matched by text.
					if (optimisticUserMsgId) {
						dispatchConversationFeed({
							type: "user.discarded",
							runtimeId: session.runtimeId,
							id: optimisticUserMsgId,
						});
					}
				} catch (err) {
					const message = err instanceof Error ? err.message : String(err);
					console.error("[useSessionManager.sendMessage] resumeTaskWithText rejected:", err);
					if (optimisticUserMsgId) {
						dispatchConversationFeed({
							type: "user.failed",
							runtimeId: session.runtimeId,
							id: optimisticUserMsgId,
						});
					}
					dispatchConversationFeed({
						type: "error.appended",
						runtimeId: session.runtimeId,
						message,
						timestamp: Date.now(),
					});
				}
				await loadSessions(session.cwd);
				return;
			}

			// 「全部完成就清空」在 Todo Runtime 于新回合开始时统一处理，见
			// packages/coding-agent/src/features/todo/todo-tool-feature.ts。放在这里只能覆盖
			// 本入口，排队入队、编辑重发与插件路径都会漏掉。

			// 新会话页上选的计划模式要赶在第一条消息之前落到 Runtime；落不上就不发，
			// 不能把「先出计划」静默降级成直接执行。
			try {
				await applyDraftPlanMode(session.runtimeId);
			} catch (err) {
				console.error("[useSessionManager.sendMessage] applyDraftPlanMode failed:", err);
				dispatchConversationFeed({
					type: "error.appended",
					runtimeId: session.runtimeId,
					message: err instanceof Error ? err.message : String(err),
					timestamp: Date.now(),
				});
				releaseCapturePreparation();
				return;
			}

			const promptMessageId = optimisticUserMsgId ?? nextId("user");
			const promptReq: PromptRequest = {
				text: text || ATTACHMENT_ONLY_PROMPT_TEXT,
				messageId: promptMessageId,
			};
			if (!hasOverride && browserCaptures.length) {
				promptReq.context = [buildBrowserCaptureContext(browserCaptures, promptMessageId)];
				promptReq.images = captureImages;
			}
			let hiddenOptimisticMessageId: string | undefined;
			// 排队消息发出前输入框已清空；失败时撤下排队快照，并把正文、附件和截图交回
			// 现有恢复路径：输入框为空就直接还原，否则进入可找回列表，不覆盖新草稿。
			const recoverQueuedSend = (id: string): void => {
				restoreStagedPendingSessionSend({
					draftKey: stagedInput?.draftKey ?? sendDraftKey,
					rawText: inputValue,
					inputSegments: inputSegments.slice(),
					hasOverride,
					attachedImages,
					mentionedFiles,
					appshot,
					browserCaptures,
					selectedModel,
					modelSupportsImages,
					optimisticMessage: createUserSnapshot(id),
				});
			};
			if (streaming) {
				// Queued messages stay out of the timeline until the Kernel appends them,
				// but their editor-only metadata must survive that wait under the same ID.
				hiddenOptimisticMessageId = promptMessageId;
				dispatchConversationFeed({
					type: "user.queued",
					runtimeId: session.runtimeId,
					message: createUserSnapshot(hiddenOptimisticMessageId),
				});
			}
			if (attachments.length > 0 || pendingEdit) {
				promptReq.attachments = attachments;
			}
			if (images && imagePaths.length === 0) {
				promptReq.images = [
					...captureImages,
					...images.map((image) => ({
						type: "image" as const,
						data: image.data,
						mimeType: image.mimeType,
					})),
				];
			}
			if (selectedModel) {
				promptReq.modelKey = selectedModel;
				// Per-model reasoning level rides alongside modelKey (see reasoning-level design).
				const level = getDefaultStore().get(reasoningByModelAtom)[selectedModel];
				if (level) promptReq.reasoning = level;
			}
			// Caller-supplied metadata first (e.g. settings AI assist model-only instruction).
			if (options?.metadata && Object.keys(options.metadata).length > 0) {
				promptReq.metadata = { ...options.metadata };
			}
			// Merge metadata and hidden instructions contributed by active plugin
			// input actions.
			const pluginStore = getDefaultStore();
			const usedInputActions: Parameters<typeof recordInputActionsUsed>[0] = [];
			const pluginInstructions: string[] = [];
			const pluginPromptContexts: Array<PluginPromptContext & { pluginId: string }> = [];
			const activeActionIds = pluginStore.get(activeInputActionIdsAtom);
			if (activeActionIds.size > 0) {
				for (const action of pluginStore.get(pluginInputActionsAtom)) {
					if (!activeActionIds.has(action.actionId)) continue;
					const decoration = action.decoratePrompt?.();
					if (decoration?.metadata) {
						promptReq.metadata = { ...promptReq.metadata, ...decoration.metadata };
					}
					if (decoration?.instructions) {
						pluginInstructions.push(
							...decoration.instructions.filter(
								(instruction) => typeof instruction === "string" && instruction.trim().length > 0,
							),
						);
					}
					if (decoration?.metadata || decoration?.instructions) {
						usedInputActions.push({ actionId: action.actionId, actionKind: "plugin" });
					}
				}
			}
			// 原生「知识检索」开关（硬隔离）：开启后本轮携带 knowledgeMode——
			// input-pipeline 暴露 kb-read 工具并注入仅模型可见的「优先查询知识库」提示。
			if (pluginStore.get(knowledgeRetrievalActiveAtom)) {
				promptReq.metadata = { ...promptReq.metadata, knowledgeMode: true };
				usedInputActions.push({
					actionId: BUILTIN_KNOWLEDGE_RETRIEVAL_ACTION_ID,
					actionKind: "builtin",
				});
			}
			// Plugin-owned attachment data stays structured until the coding-agent
			// input boundary. Legacy metadata/instructions remain supported.
			// 插件 sendPrompt 不消费：promptAttachment 是用户为下一条手动消息挂的，
			// 被插件静默发送吃掉会既丢附件又让用户困惑。
			const promptAttachment = options?.source === "plugin" ? null : pluginStore.get(promptAttachmentAtom);
			if (promptAttachment) {
				if (promptAttachment.metadata) {
					promptReq.metadata = { ...promptReq.metadata, ...promptAttachment.metadata };
				}
				pluginInstructions.push(
					...(promptAttachment.instructions ?? []).filter(
						(instruction) => typeof instruction === "string" && instruction.trim().length > 0,
					),
				);
				if (promptAttachment.context) {
					pluginPromptContexts.push({
						pluginId: promptAttachment.ownerPluginId,
						...structuredClone(promptAttachment.context),
					});
				}
				if (promptAttachment.lifecycle !== "sticky") {
					pluginStore.set(promptAttachmentAtom, null);
				}
			}
			if (pluginInstructions.length > 0) {
				promptReq.metadata = { ...promptReq.metadata, pluginInstructions };
			}
			if (pluginPromptContexts.length > 0) {
				promptReq.metadata = { ...promptReq.metadata, pluginPromptContexts };
			}
			recordInputActionsUsed(usedInputActions);
			// 恒置 followUp：streaming 中入 kernel 队列、立即收 queued 回执；
			// 空闲时 kernel 忽略该字段直接开 turn。即便 isStreamingAtom 与主进程真实状态
			// 失步，最坏结果也是入队而非 SESSION_BUSY 丢消息。
			promptReq.streamingBehavior = options?.streamingBehavior ?? "followUp";
			let sendResult: SendMessageResult | undefined;
			try {
				if (stagedInput) {
					getDefaultStore().set(pendingSessionSendAtom, null);
					dispatchConversationFeed({ type: "turn.pending", startedAt: Date.now() });
					setActiveSessionStreaming(true);
				} else {
					// prompt IPC 直到整轮结束才返回；admission 期间先点亮忙碌态，界面才会显示正在回复与停止按钮。
					setActiveSessionStreaming(true);
				}
				perfSendMark("await-plugin-host", interactionId);
				// 只等首次激活：热重载期间旧工具注册仍有效（last-known-good），
				// 不再让插件集合变化把每次发送挡住最长 5 秒。
				await waitForPluginHostFirstReady();
				perfSendMark("prompt-ipc-start", interactionId);
				releaseCapturePreparation();
				const promptPromise = window.astravia.session.prompt(
					session.runtimeId,
					promptReq,
					interactionId ? { interactionId } : undefined,
				);
				perfSendComplete("prompt-dispatched", interactionId);
				const outcome = await promptPromise;
				perfSendMark("prompt-ipc-end", interactionId);
				if (outcome?.status === "queued") {
					if (optimisticUserMsgId) {
						// 以为空闲实则已在跑：消息已入 kernel 队列，撤掉抢先的乐观气泡，
						// 待 Kernel 追加同一 id 的消息时重新上屏，保证顺序与模型可见一致。
						dispatchConversationFeed({
							type: "user.deferred",
							runtimeId: session.runtimeId,
							id: optimisticUserMsgId,
						});
					}
					sendResult = { status: "queued", queueItemId: outcome.queueItemId };
				} else if (outcome?.status === "failed") {
					if (hiddenOptimisticMessageId) {
						// 带 turnId 说明这一轮已收下这条消息、它会留在历史里；
						// 再还原回输入框会让用户重发出第二条。只有没开成一轮的拒绝才找回。
						if (!outcome.turnId) recoverQueuedSend(hiddenOptimisticMessageId);
						dispatchConversationFeed({
							type: "user.discarded",
							runtimeId: session.runtimeId,
							id: hiddenOptimisticMessageId,
						});
					}
					if (optimisticUserMsgId && !outcome.turnId) {
						dispatchConversationFeed({
							type: "user.failed",
							runtimeId: session.runtimeId,
							id: optimisticUserMsgId,
						});
					}
					// A terminal failure is a normal prompt receipt, not a rejected IPC call.
					// Render it here as the authoritative fallback when the event stream is
					// delayed or lost. The feed merges the later error event by turnId.
					const message =
						outcome.error?.message?.trim() || i18n.t("chat:messageList.errorBlock.kinds.unknown.title");
					dispatchConversationFeed({
						type: "error.appended",
						runtimeId: session.runtimeId,
						message,
						timestamp: Date.now(),
						...(outcome.turnId ? { turnId: outcome.turnId } : {}),
						details: toChatErrorDetails(outcome.error),
					});
					setActiveSessionStreaming(false);
					setRetryProgress(null);
					sendResult = { status: "failed", error: { message } };
				} else {
					sendResult = { status: "sent" };
					// 整轮已正常收尾；即使事件流未送达，也不能把界面留在忙碌态。
					setActiveSessionStreaming(false);
				}
			} catch (err) {
				if (hiddenOptimisticMessageId) {
					recoverQueuedSend(hiddenOptimisticMessageId);
					dispatchConversationFeed({
						type: "user.discarded",
						runtimeId: session.runtimeId,
						id: hiddenOptimisticMessageId,
					});
				}
				// The rejected send never reached the Runtime; it must not come back as unconfirmed.
				if (optimisticUserMsgId) {
					dispatchConversationFeed({ type: "user.failed", runtimeId: session.runtimeId, id: optimisticUserMsgId });
				}
				// RuntimeHost.prompt 现在会先把 prompt 期同步抛错（"No model
				// selected" / "No API key found" / "Agent is already processing"
				// 等）转换成 error 事件广播给所有订阅者，再把异常向上抛——所以
				// 正常情况下这里 catch 到的时候 chat 里已经多了一条 error block。
				// 但保留这层兜底是因为：(1) 旧版 RuntimeHost 或其它 host 实现未
				// 必有合成事件机制；(2) IPC 链路自身（preload / electron）出错
				// 时不会经过 RuntimeHost。任何 reject 在这里直接落成一条 error
				// 气泡，杜绝「按了发送但屏幕完全没反应」的死寂体验。
				const message = err instanceof Error ? err.message : String(err);
				console.error("[useSessionManager.sendMessage] prompt rejected:", err);
				// The feed shows a failure reported by both this rejection and its error event once.
				dispatchConversationFeed({
					type: "error.appended",
					runtimeId: session.runtimeId,
					message,
					timestamp: Date.now(),
				});
				// 被拒绝的 prompt 没有开启 turn，也就不会有 agent_end 来收尾。本次发送开启的
				// 流式态（新会话暂存发送会抢先置为 true）必须在这里退出，否则界面一直“处理中”，
				// 停止按钮对着一个并不存在的 turn 调 abort，永远停不下来。
				if (!streaming) {
					setActiveSessionStreaming(false);
					setRetryProgress(null);
				}
				sendResult = { status: "failed", error: { message } };
			}
			// 归一回项目根 bucket，否则「对话」session 刷的是没用的子目录桶，
			// 侧边栏默认列表（挂在根 bucket）拿不到这一轮的对账更新。
			void loadSessions(conversationBucketCwd(session.cwd, defaultConversationCwdRef.current)).catch((err) => {
				console.warn("[useSessionManager.sendMessage] background session list refresh failed", err);
			});
			return sendResult;
		},
		[
			// 输入文本调用时读 store，其余输入相关值读 ref，不再入依赖，保证
			// sendMessage 身份在打字时稳定，避免下游
			// Virtuoso footer 重挂载（footer 内的插件 turn 卡会因此闪烁/重查）。
			setAttachedImages,
			setMentionedFiles,
			loadSessions,
			ensureLocalSession,
			setPromptSuggestions,
			setActiveSessionStreaming,
			setRetryProgress,
			bumpSuggestionToken,
		],
	);

	const abortMessage = useCallback(async () => {
		if (!activeSession?.runtimeId) return;
		await window.astravia.session.abort(activeSession.runtimeId);
	}, [activeSession]);

	// 立即发送某条排队消息。Kernel 原子执行 take → cancel → start；Renderer
	// 只等待带 Turn/message 身份的事实事件，不在本地猜测消费或中断时机。
	const sendQueuedNow = useCallback(async (runtimeId: string, id: string) => {
		try {
			await window.astravia.session.sendQueuedMessageNow(runtimeId, id);
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			console.error("[useSessionManager.sendQueuedNow] failed:", err);
			dispatchConversationFeed({ type: "error.appended", runtimeId, message, timestamp: Date.now() });
		}
	}, []);

	return { sendMessage, abortMessage, sendQueuedNow };
}

/**
 * 用「中止后替换最后一条用户消息」实现编辑重发。
 *
 * 中止（abort）在 runtime 侧是异步收尾的：`onRunningChanged(false)` 先到、内部状态
 * 后落地的那一小段时间里，替换请求会被拒一次。这一次失败是纯时序问题，
 * 重试几百毫秒就能过，不该冒泡成「连接失败」把用户吓一跳。
 */
export async function replaceLastUserMessageWithRetry(
	runtimeId: string,
	entryId: string,
	/** 仅供测试注入：默认退避序列覆盖 abort 收尾那一段。 */
	delays: readonly number[] = [0, 250, 600],
): Promise<void> {
	let lastError: unknown;
	for (const delay of delays) {
		if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
		try {
			await window.astravia.session.replaceLastUserMessage(runtimeId, entryId);
			return;
		} catch (error) {
			lastError = error;
		}
	}
	throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
