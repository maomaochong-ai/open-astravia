import { InputBarToolbar } from "../../components/input-bar/InputBarToolbarActions";
import { ComposerPluginActions } from "../../components/input-bar/ComposerPluginActions";
import { TeamModelSelector } from "./TeamModelSelector";
import {
	type InputSegment,
	isImagePath,
	parseInputSegments,
	segmentsToText,
	toTokenPath,
} from "@shared/lib/input-tokens";
import { persistBase64Images } from "@shared/lib/persist-input-images";
import { prepareLocalAttachments } from "@shared/lib/remote-attachments";
import { pathBasename, toAstraviaFileUrl } from "@shared/lib/utils";
import { filePreviewAtom } from "@shared/store/file-preview-atoms";
import { appshotAttachmentAtom, browserCapturesAtom, pluginConversationOverrideAtom, promptAttachmentAtom } from "@shared/store/atoms";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { useTranslation } from "react-i18next";
import { publishPluginTurnStart } from "@domains/plugins/runtime/plugin-host-bridge";
import { useBottomPanelPills } from "@domains/bottom-panel/hooks/useBottomPanelPills";
import { useTeamQueueSource } from "./useTeamQueueSource";
import type { QueueRecallTarget } from "../../hooks/useQueueCardModel";
import { ModelMenuFooterContext } from "../../components/input-bar/model-menu-footer-context";
import type { WorkSurfaceScope } from "@shared/workspace/work-surface";
import { InputBar } from "../../components/InputBar";
import { ContextRing } from "../../components/ContextRing";
import type { AtPanelItem } from "../../components/AtPanel";
import type { InputBarContentWidth, InputBarDrawerItem, InputBarModel } from "../../components/input-bar/types";
import { useInputBarContextMenuModel } from "../../components/input-bar/useInputBarContextMenuModel";
import { useInputBarTriggerModel } from "../../components/input-bar/useInputBarTriggerModel";
import { useSpeechInput } from "../../components/input-bar/useSpeechInput";
import { useInputBarInteractionSource } from "../../components/input-bar/useInputBarSources";
import {
	getInputEditor,
	insertInputParts,
	insertMemberToken,
	type InputInsertionPart,
	readInputSegments,
	removeMemberToken,
} from "../../components/input-bar/editor/inputEditorHandle";
import {
	useContextRingModel,
	useContextRingScopeModels,
	type ContextRingModel,
} from "../../hooks/useContextRingModel";
import { useExecutionModeSelectorModel } from "../../hooks/useExecutionModeSelectorModel";
import type { TeamAttachmentViewModel, TeamChatActions, TeamComposerViewModel } from "./teamChatModel";
import { agentAvatarUrl } from "@shared/agent-teams/agent-avatar";
import {
	ASTRAVIA_PATH_META_MIME,
	ASTRAVIA_PATH_MIME,
	type DropDragKind,
	detectDropKind,
	parseDropPathMeta,
	parseFileUriList,
	readDropSnapshot,
} from "../../drop-payload";

interface DroppedAttachment extends TeamAttachmentViewModel {
	readonly isDirectory: boolean;
}

function attachmentFromPath(path: string, isDirectory = false): DroppedAttachment {
	return {
		path,
		name: pathBasename(path),
		// 目录即使名字以图片扩展名结尾也要按文件节点插入，不能拿图片 token 表示。
		kind: !isDirectory && isImagePath(path) ? "image" : "file",
		isDirectory,
	};
}

function droppedFileIsDirectory(file: File, item: DataTransferItem | undefined): boolean {
	if (item && typeof item.webkitGetAsEntry === "function") {
		const entry = item.webkitGetAsEntry();
		if (entry?.isDirectory) return true;
	}
	return file.type === "" && file.size === 0;
}

function insertDroppedAttachments(additions: readonly DroppedAttachment[]): void {
	if (additions.length === 0) return;
	const seen = new Set<string>();
	for (const segment of readInputSegments()) {
		if (segment.kind === "file" || segment.kind === "image") seen.add(toTokenPath(segment.path));
	}
	const parts: InputInsertionPart[] = [];
	for (const attachment of additions) {
		const path = toTokenPath(attachment.path);
		if (!path || seen.has(path)) continue;
		seen.add(path);
		parts.push(
			attachment.kind === "image"
				? { kind: "image", path }
				: { kind: "file", path, isDirectory: attachment.isDirectory },
		);
	}
	if (parts.length > 0) insertInputParts(parts);
}

function projectTeamDraftSegments(
	model: Pick<TeamComposerViewModel, "draft" | "draftMemberMentions" | "members">,
): readonly InputSegment[] {
	const mentions = [...(model.draftMemberMentions ?? [])].sort((left, right) => left.start - right.start);
	if (mentions.length === 0) return parseInputSegments(model.draft).segments;
	const members = new Map(model.members.map((member) => [member.id, member]));
	const segments: InputSegment[] = [];
	let cursor = 0;
	for (const mention of mentions) {
		const member = members.get(mention.participantId);
		if (
			!member ||
			mention.start < cursor ||
			mention.end > model.draft.length ||
			model.draft.slice(mention.start, mention.end) !== `@${mention.handle}`
		)
			continue;
		segments.push(...parseInputSegments(model.draft.slice(cursor, mention.start)).segments);
		segments.push({
			kind: "member",
			memberId: member.id,
			handle: mention.handle,
			label: member.name,
			avatar: agentAvatarUrl(member),
			meta: `@${mention.handle}`,
		});
		cursor = mention.end;
	}
	segments.push(...parseInputSegments(model.draft.slice(cursor)).segments);
	return segments;
}

export function TeamComposerConnector({
	model,
	actions,
	workSurface,
	onExpandedChange,
	contentWidth = "compact",
	focusRequest = 0,
}: {
	readonly model: TeamComposerViewModel;
	readonly actions: TeamChatActions;
	readonly workSurface: WorkSurfaceScope | null;
	readonly contentWidth?: InputBarContentWidth;
	/** 命令区展开回调：新会话页据此淡出 hero，否则 hero（含装饰件）会压住向上生长的面板。 */
	readonly onExpandedChange?: (expanded: boolean) => void;
	/** 外部请求把焦点移回输入框（文本选择菜单插入后）。 */
	readonly focusRequest?: number;
}): JSX.Element {
	const { t } = useTranslation("chat");
	const setFilePreview = useSetAtom(filePreviewAtom);
	// 插件挂在输入框上的引用：团队会话与单专家共用同一个 atom，展示与摘除都得接上，
	// 否则用户在落地区点了一下，输入框这边毫无反应。
	const [promptAttachment, setPromptAttachment] = useAtom(promptAttachmentAtom);
	const appshotAttachment = useAtomValue(appshotAttachmentAtom);
	const browserCaptures = useAtomValue(browserCapturesAtom);
	const setPluginConversation = useSetAtom(pluginConversationOverrideAtom);
	const teamCwd = model.workspace?.cwd ?? null;
	const teamSessionId = model.activeSessionId ?? null;
	// 团队会话从来不会写进 activeSessionAtom，插件那边因此既不知道工作目录、也收不到轮次
	// 事件。这里把团队工作区显式报给事件桥，落地区挂上来的东西发送后才有地方可落。
	const publishedRef = useRef<string | null>(null);
	useEffect(() => {
		const token = `${teamSessionId ?? ""}:${teamCwd ?? ""}`;
		publishedRef.current = token;
		setPluginConversation({ id: teamSessionId, cwd: teamCwd });
		return () => {
			// 新会话页与团队会话页可能短暂同时挂载：只有还是自己那一份时才收回，
			// 否则会把后挂载的那个工作区一起清掉。
			if (publishedRef.current === token) setPluginConversation(null);
		};
	}, [setPluginConversation, teamCwd, teamSessionId]);
	const [dragKind, setDragKind] = useState<"files" | "internal" | null>(null);
	const isStreaming = model.status === "sending" || model.status === "streaming" || model.status === "cancelling";
	const isEmpty = model.draft.trim().length === 0 && model.attachments.length === 0;
	const { draft, draftMemberMentions, members } = model;
	const editorSegments = useMemo(
		() => projectTeamDraftSegments({ draft, draftMemberMentions, members }),
		[draft, draftMemberMentions, members],
	);
	const atItems = useMemo<readonly AtPanelItem[]>(
		() => model.members.map((member) => {
			const handle = member.handle.trim() || member.id;
			const isLeader = member.id === model.leaderMemberId;
			const roleLabel = isLeader
				? model.labels.leaderRoute
				: member.name.trim() || model.labels.memberRoleFallback;
			return {
				kind: "team-member",
				id: member.id,
				name: member.name.trim() || `@${handle}`,
				insertText: `@${handle} `,
				avatar: agentAvatarUrl(member),
				meta: `${roleLabel} · @${handle}`,
				keywords: [handle, roleLabel],
			};
		}),
		[model.leaderMemberId, model.labels, model.members],
	);
	const handleAtItemSelect = useCallback((item: AtPanelItem) => {
		const handle = item.insertText.trim().replace(/^@+/, "");
		insertMemberToken(item.id, handle, item.name.replace(/^@+/, "") || handle, item.avatar, item.meta, {
			replaceTrigger: true,
		});
	}, []);
	const trigger = useInputBarTriggerModel({
		activeSession:
		model.workspace?.cwd && model.activeSessionId
				? { cwd: model.workspace.cwd, runtimeId: model.activeSessionId }
				: null,
		canSend: model.canSend,
		firstSuggestion: undefined,
		focusInputRequest: focusRequest,
		hasSession: model.editorEnabled,
		isEmpty,
		isStreaming,
		activityWorkspaceId: model.workspace?.id,
		onAbort: actions.abort,
		...(onExpandedChange ? { onExpandedChange } : {}),
		onSend: (_overrideText, context) => {
			// 团队会话没有插件可订阅的单一 runtime，轮次开始由这里直报。
			publishPluginTurnStart();
			// 发出去就摘掉，与单专家一致：附件描述的是「这一条带着什么」，留在下沿会
			// 让用户以为下一条还带着它。`sticky` 由插件自己决定何时清。
			if (promptAttachment && promptAttachment.lifecycle !== "sticky") setPromptAttachment(null);
			console.info("[agent-team] input trigger send", {
				activeSessionId: model.activeSessionId,
				canSend: model.canSend,
				status: model.status,
				draftLength: model.draft.trim().length,
				attachmentCount: model.attachments.length,
			});
			return actions.send(context?.streamingBehavior);
		},
		onAtItemSelect: handleAtItemSelect,
	});
	const speechInput = useSpeechInput(model.editorEnabled);
	const interactions = useInputBarInteractionSource(model.runtimeSessionIds ?? []);
	const executionModeModel = useExecutionModeSelectorModel({
		mode: model.executionMode ?? "full-access",
		isStreaming,
		onSelectMode: actions.setExecutionMode ?? (() => undefined),
	});
	const contextUsageModel = useContextRingModel({
		usage: model.contextUsage ?? null,
		isCompacting: model.isCompacting ?? false,
	}, true);
	const contextScopes = useContextRingScopeModels(
		model.members.map((member) => {
			const runtimeSessionId = model.memberRuntimeIds?.[member.id];
			return {
				id: member.id,
				label: member.name,
				avatar: member.avatar,
				blueprintId: member.blueprintId,
				usage: runtimeSessionId ? model.contextUsagesByRuntime?.[runtimeSessionId] ?? null : null,
				isCompacting: runtimeSessionId ? model.compactingByRuntime?.[runtimeSessionId] === true : false,
			};
		}),
		true,
	);
	const contextRingModel = contextUsageModel
		? contextUsageModel
		: (contextScopes[0]?.model ?? null);
	const renderContextRing = useCallback(
		(model: ContextRingModel) => (
			<ContextRing.Root model={model}>
				<ContextRing.Trigger className="mr-1 shrink-0" />
				<ContextRing.Content>
					{contextScopes.length > 1 ? (
						<ContextRing.ScopeList>
							{contextScopes.map((scope) => (
								<ContextRing.Scope key={scope.id} {...scope} />
							))}
						</ContextRing.ScopeList>
					) : null}
					<ContextRing.Details />
				</ContextRing.Content>
			</ContextRing.Root>
		),
		[contextScopes],
	);
	const contextMenu = useInputBarContextMenuModel({
		activeRuntimeId: model.activeSessionId ?? undefined,
		hasSession: model.editorEnabled,
	});
	const imageAttachments = useMemo(
		() =>
			model.attachments
				.filter((attachment) => attachment.kind === "image")
				.map((attachment, index) => ({
					path: attachment.path,
					name: attachment.name,
					url: toAstraviaFileUrl(attachment.path),
					label: t("inputBar.capsule.imageBadge", { index: index + 1 }),
				})),
		[model.attachments, t],
	);
	const bottomPanelPills = useBottomPanelPills(workSurface);
	// 与普通会话同款的队列抽屉：镜像协调 Runtime 的 kernel 队列。
	const queue = useTeamQueueSource(model.coordinationRuntimeId);
	const queueRuntimeId = model.coordinationRuntimeId;
	// 撤回落到团队自己的草稿（draftsByTeam），而不是全局输入框：团队会话不写 activeSession。
	const teamModelRef = useRef(model);
	teamModelRef.current = model;
	const mountedRef = useRef(false);
	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
		};
	}, []);
	const recallTarget = useMemo<QueueRecallTarget | undefined>(() => {
		if (!queueRuntimeId) return undefined;
		const scope = model.activeSessionId;
		return {
			hasDraft: () => {
				const current = teamModelRef.current;
				// 与单会话 composerHasDraft 同口径：文本、附件、插件粘贴件都算「已有内容」，
				// 少算一种就会在撤回时静默覆盖用户正在写的东西。
				return (
					current.draft.trim().length > 0 ||
					current.attachments.length > 0 ||
					Boolean(promptAttachment) ||
					Boolean(appshotAttachment) ||
					browserCaptures.length > 0
				);
			},
			applyDraft: (draft) => {
				// 撤回期间切走会话：内容属于上一个会话的草稿桶，不能写进当前输入框。
				if (teamModelRef.current.activeSessionId !== scope) return;
				// 团队草稿里的图片是路径段：内联 base64 附件先落盘再并进段落，
				// 否则带图的排队消息撤回后只剩文字（单会话走全局 atom，不会丢）。
				const applyWithImages = (paths: readonly string[]): void => {
					const segments = [
						...draft.segments,
						...paths.map((imagePath) => ({ kind: "image" as const, path: imagePath })),
					];
					actions.setDraft(segmentsToText(segments), segments);
				};
				if (draft.attachedImages.length === 0) {
					applyWithImages([]);
					return;
				}
				void persistBase64Images(
					draft.attachedImages.map((image) => ({ data: image.data, mimeType: image.mimeType, name: image.name })),
					model.activeSessionId,
					// 内联 base64 图只可能来自剪贴板（拖放进来自带路径），所以照实记作 paste；
					// 统计分析里没有「队列撤回」这个来源。
					"paste",
				).then(applyWithImages);
			},
		};
	}, [
		actions,
		appshotAttachment,
		browserCaptures,
		model.activeSessionId,
		promptAttachment,
		queueRuntimeId,
	]);
	const handleSendQueued = useCallback(
		(itemId: string) => {
			if (!queueRuntimeId) return;
			void window.astravia.session.sendQueuedMessageNow(queueRuntimeId, itemId).catch((cause: unknown) => {
				console.warn("[agent-team] send queued message failed", { queueRuntimeId, itemId, cause });
			});
		},
		[queueRuntimeId],
	);

	const drawerItems = useMemo<InputBarDrawerItem[]>(() => {
		const items: InputBarDrawerItem[] = [];
		if (interactions.sandboxPermission) {
			items.push({
				kind: "sandbox-permission",
				id: interactions.sandboxPermission.requestId,
				label: t("inputBar.drawer.permissionLabel"),
				desc: t("inputBar.drawer.permissionDesc"),
				pulsing: true,
				request: interactions.sandboxPermission,
			});
		}
		if (queue.items.length > 0 && queueRuntimeId) {
			items.push({
				kind: "queue",
				id: "queue",
				label: t("inputBar.drawer.queueLabel"),
				desc: queue.paused
					? t("inputBar.drawer.queuePausedDesc", { count: queue.items.length })
					: t("inputBar.drawer.queueDesc", { count: queue.items.length }),
				pulsing: queue.paused,
				runtimeId: queueRuntimeId,
				onSendNow: handleSendQueued,
				...(recallTarget ? { recallTarget } : {}),
			});
		}
		return items;
	}, [
		handleSendQueued,
		interactions.sandboxPermission,
		queue.items.length,
		queue.paused,
		queueRuntimeId,
		recallTarget,
		t,
	]);

	const detectDragKind = useCallback(
		(event: DragEvent): DropDragKind | null => detectDropKind(readDropSnapshot(event)),
		[],
	);
	const onDragEnter = useCallback((event: DragEvent<Element>) => {
		const kind = detectDragKind(event);
		if (!kind || !model.editorEnabled) return;
		event.preventDefault();
		event.stopPropagation();
		setDragKind(kind);
	}, [detectDragKind, model.editorEnabled]);
	const onDragOver = useCallback((event: DragEvent<Element>) => {
		if (!detectDragKind(event) || !model.editorEnabled) return;
		event.preventDefault();
		event.stopPropagation();
		event.dataTransfer.dropEffect = "copy";
	}, [detectDragKind, model.editorEnabled]);
	const onDragLeave = useCallback((event: DragEvent<Element>) => {
		event.preventDefault();
		event.stopPropagation();
		const related = event.relatedTarget;
		if (related instanceof Node && event.currentTarget.contains(related)) return;
		setDragKind(null);
	}, []);
	const onDrop = useCallback((event: DragEvent<Element>) => {
		// 与 useSessionDropZoneModel 同理：先拦住，避免编辑器把路径当纯文本插进去。
		if (model.editorEnabled) {
			event.preventDefault();
			event.stopPropagation();
		}
		const kind = detectDragKind(event);
		setDragKind(null);
		if (!kind || !model.editorEnabled) return;
		if (kind === "internal") {
			const path = event.dataTransfer.getData(ASTRAVIA_PATH_MIME);
			if (!path) return;
			const meta = parseDropPathMeta(event.dataTransfer.getData(ASTRAVIA_PATH_META_MIME));
			insertDroppedAttachments([attachmentFromPath(path, meta.isDirectory === true)]);
			return;
		}
		const files = Array.from(event.dataTransfer.files);
		if (files.length === 0) {
			// Windows 原生拖拽拿不到 File 对象时退回 URI 列表。
			const uriPaths = parseFileUriList(event.dataTransfer.getData("text/uri-list"));
			if (uriPaths.length > 0) insertDroppedAttachments(uriPaths.map((path) => attachmentFromPath(path)));
			return;
		}
		const items = event.dataTransfer.items ? Array.from(event.dataTransfer.items) : [];
		const additions: DroppedAttachment[] = [];
		for (let index = 0; index < files.length; index += 1) {
			const file = files[index];
			if (!file) continue;
			const path = window.astravia.fs.pathForFile(file);
			if (path) additions.push(attachmentFromPath(path, droppedFileIsDirectory(file, items[index])));
		}
		if (additions.length === 0) return;
		const editor = getInputEditor();
		const sessionId = model.activeSessionId;
		const projectCwd = model.projectCwd;
		void prepareLocalAttachments(additions, { cwd: projectCwd, sessionId })
			.then((prepared) => {
				if (!mountedRef.current) return;
				const current = teamModelRef.current;
				if (
					!current.editorEnabled ||
					current.activeSessionId !== sessionId ||
					current.projectCwd !== projectCwd ||
					getInputEditor() !== editor
				) {
					return;
				}
				insertDroppedAttachments(prepared);
			})
			.catch((cause: unknown) => {
				console.error("[agent-team] prepare dropped attachments failed", cause);
			});
	}, [detectDragKind, model.activeSessionId, model.editorEnabled, model.projectCwd]);

	const routing = useMemo<InputBarModel["routing"]>(() => {
		const defaultRole = model.labels.memberRoleFallback;
		return {
			labels: {
				trigger: t("inputBar.mention.trigger"),
				title: t("inputBar.mention.title"),
				hint: t("inputBar.mention.hint"),
				empty: t("inputBar.mention.empty"),
				clear: t("inputBar.mention.clear"),
				selected: (count: number) => t("inputBar.mention.selected", { count }),
			},
			participants: model.members.map((member) => {
				const isLeader = member.id === model.leaderMemberId;
				const roleLabel = isLeader
					? model.labels.leaderRoute
					: member.name.trim() || defaultRole;
				return {
					id: member.id,
					name: member.name,
					avatar: agentAvatarUrl(member),
					blueprintId: member.blueprintId,
					badgeLabel: roleLabel,
					selected: member.selected,
					status: member.status,
					onSelect: () => {
						if (member.selected) {
							removeMemberToken(member.id);
							return;
						}
						const handle = member.handle.trim() || member.id;
						insertMemberToken(member.id, handle, member.name, agentAvatarUrl(member), `@${handle}`);
					},
				};
			}),
		};
	}, [actions, model.labels, model.leaderMemberId, model.members, t]);

	const inputModel: InputBarModel = {
		contentWidth,
		dropZone: {
			dragKind,
			enabled: model.editorEnabled,
			labels: {
				releaseToRef: t("dropZone.releaseToRef"),
				internalRef: t("dropZone.internalRef"),
				externalRef: t("dropZone.externalRef"),
			},
			onDragEnter,
			onDragOver,
			onDragLeave,
			onDrop,
		},
		isStreaming,
		pendingQuestion: interactions.pendingQuestion,
		pendingMcpElicitation: interactions.pendingMcpElicitation,
		imageAttachments,
		activeActions: [],
		appshotAttachment: null,
		hasSession: model.editorEnabled,
		canSend: model.canSend,
		isEmpty,
		showPlaceholder: model.draft.length === 0,
		hasCapsules: model.attachments.length > 0,
		effectiveCwd: model.workspace?.cwd ?? "",
		placeholderTexts: [model.labels.placeholder],
		placeholderRotating: false,
		isFocused: trigger.isFocused,
		drawerItems,
		drawerActiveTab: null,
		todo: null,
		goal: null,
		bottomPanelPills,
		speechInput,
		hasPromptAttachment: Boolean(promptAttachment),
		promptAttachmentIcon: promptAttachment?.icon,
		promptAttachmentIconUrl: promptAttachment?.ownerPluginIconUrl,
		promptAttachmentLabel: promptAttachment?.label,
		promptAttachmentLabels:
			promptAttachment?.labels ?? (promptAttachment ? [promptAttachment.label] : undefined),
		pendingMessageEdit: Boolean(model.pendingEdit),
		pendingEditHint: t(
			model.pendingEdit?.mode === "branch" ? "messageList.edit.pendingBranchHint" : "messageList.edit.pendingHint",
		),
		cancelPendingEditLabel: t("messageList.interrupt.cancel"),
		contextMenu: contextMenu.contextMenu,
			editor: {
			namespace: `team-chat:${model.activeSessionId ?? "new"}`,
			value: model.draft,
			segments: editorSegments,
			history: model.history,
			onValueChange: actions.setDraft,
			persistenceId: model.activeSessionId,
			cwd: model.projectCwd,
		},
		commands: {
			slashOpen: trigger.slashOpen,
			slashVisible: trigger.slashVisible,
			slashFilter: trigger.slashFilter,
			atOpen: trigger.atOpen,
			atFilter: trigger.atFilter,
			atItems,
			onTriggerChange: trigger.handleTriggerChange,
			onSlashClose: trigger.handleSlashClose,
			onSlashSelect: trigger.handleSlashSelect,
			onConnectorSelect: trigger.handleConnectorSelect,
			onAtClose: trigger.handleAtClose,
			onAtSelect: trigger.handleAtSelect,
			onOpen: trigger.handlePlusClick,
		},
		routing,
		leadingTools: [{ kind: "execution-mode", model: executionModeModel }],
		trailingTools: contextRingModel ? [{ kind: "context-usage", model: contextRingModel, render: renderContextRing }] : [],
		sendBehavior: "queueable",
		labels: {
			capsule: {
				removeDefault: t("inputBar.capsule.removeDefault"),
				removeImage: t("inputBar.capsule.removeImage"),
				removeTooltip: (path) => t("inputBar.capsule.removeTooltip", { path }),
				activeGroup: (count) => t("inputBar.capsule.activeGroup", { count }),
			},
			permission: {
				deny: t("inputBar.permission.deny"),
				allow: t("inputBar.permission.allow"),
				allowSession: t("inputBar.permission.allowSession"),
			},
			toolbar: {
				add: t("inputBar.toolbar.add"),
				// 团队输入栏没有技能抽屉，加号只打开文件与连接器，所以不复用「技能」那份文案。
				skills: t("inputBar.toolbar.add"),
				addTooltip: t("inputBar.toolbar.addTooltip"),
				addImage: model.labels.attachImage,
				attachFile: model.labels.attachFile,
				queue: t("inputBar.drawer.queueLabel"),
			},
		},
		actions: {
			setFocused: trigger.setIsFocused,
			setDrawerActiveTab: trigger.setDrawerActiveTab,
			handleEnter: trigger.handleEnter,
			handleContextMenu: contextMenu.onContextMenu,
			removeImage: actions.removeAttachment,
			openImagePreview: (index) => setFilePreview({ items: imageAttachments, index }),
			removePromptAttachment: () => setPromptAttachment(null),
			removeAppshot: () => undefined,
			handleSelectImages: actions.selectImages,
			handleSelectFiles: actions.selectFiles,
			handleSend: trigger.handleSend,
			handleGuide: trigger.handleGuide,
			handleAbort: trigger.handleAbort,
			cancelPendingEdit: actions.cancelEdit,
		},
	};

	return (
		// 与单专家会话同一处：权限模式（沙箱 / 完全访问）交给模型菜单底栏渲染。
		// 团队输入栏此前没接这个 context，团队模型菜单的底栏因此既没有沙箱、也没有设置齿轮。
		<ModelMenuFooterContext.Provider value={executionModeModel}>
			<InputBar model={inputModel}>
				<InputBarToolbar model={inputModel}>
					{/* 与普通会话同款：插件动作按钮排在模型选择器左侧。 */}
					<ComposerPluginActions />
					<TeamModelSelector
						key={`${model.teamId}:${model.activeSessionId ?? "new"}`}
						model={model}
						actions={actions}
					/>
				</InputBarToolbar>
			</InputBar>
		</ModelMenuFooterContext.Provider>
	);
}
