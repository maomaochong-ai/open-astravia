import { InputBarToolbar } from "../../components/input-bar/InputBarToolbarActions";
import { PluginComposerActions } from "../../components/input-bar/PluginComposerActions";
import { TeamModelSelector } from "./TeamModelSelector";
import {
	type InputSegment,
	isImagePath,
	parseInputSegments,
	toTokenPath,
} from "@shared/lib/input-tokens";
import { prepareLocalAttachments } from "@shared/lib/remote-attachments";
import { pathBasename, toAstraviaFileUrl } from "@shared/lib/utils";
import { filePreviewAtom } from "@shared/store/file-preview-atoms";
import { pluginConversationOverrideAtom, promptAttachmentAtom } from "@shared/store/atoms";
import { useAtom, useSetAtom } from "jotai";
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type DragEvent } from "react";
import { useTranslation } from "react-i18next";
import { publishPluginTurnStart } from "@domains/plugins/runtime/plugin-host-bridge";
import { useBottomPanelPills } from "@domains/bottom-panel/hooks/useBottomPanelPills";
import { ModelMenuFooterContext } from "../../components/input-bar/model-menu-footer-context";
import type { WorkSurfaceScope } from "@shared/workspace/work-surface";
import { InputBar } from "../../components/InputBar";
import { ContextRing } from "../../components/ContextRing";
import type { AtPanelItem } from "../../components/AtPanel";
import type {
	InputBarCardDecorProps,
	InputBarContentWidth,
	InputBarDrawerItem,
	InputBarModel,
} from "../../components/input-bar/types";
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
	cardDecor,
}: {
	readonly model: TeamComposerViewModel;
	readonly actions: TeamChatActions;
	readonly workSurface: WorkSurfaceScope | null;
	readonly contentWidth?: InputBarContentWidth;
	/** 命令区展开回调：新会话页据此淡出 hero，否则 hero（含装饰件）会压住向上生长的面板。 */
	readonly onExpandedChange?: (expanded: boolean) => void;
	/** 外部请求把焦点移回输入框（文本选择菜单插入后）。 */
	readonly focusRequest?: number;
	/** 画在输入框卡片内部的宿主装饰；新会话页传完整冬季装饰，已有团队会话传仅冰霜装饰。 */
	readonly cardDecor?: ComponentType<InputBarCardDecorProps>;
}): JSX.Element {
	const { t } = useTranslation("chat");
	const setFilePreview = useSetAtom(filePreviewAtom);
	// 插件挂在输入框上的引用：团队会话与单专家共用同一个 atom，展示与摘除都得接上，
	// 否则用户在落地区点了一下，输入框这边毫无反应。
	const [promptAttachment, setPromptAttachment] = useAtom(promptAttachmentAtom);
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
	// 团队队列读本地 outbox（model.queuedSends）：团队发送不进 kernel 队列
	// （见 team-send-queue.ts），所以不能像普通会话那样订阅协调 Runtime。
	const queuedSends = model.queuedSends ?? [];
	const teamModelRef = useRef(model);
	teamModelRef.current = model;
	const mountedRef = useRef(false);
	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
		};
	}, []);
	const handleSendQueued = useCallback(
		(itemId: string) => {
			void actions.sendQueuedNow(itemId);
		},
		[actions],
	);
	const handleRecallQueued = useCallback(
		(itemId: string) => {
			const entry = actions.recallQueuedSend(itemId);
			if (!entry) return;
			// 撤回落到团队草稿：用 entry 的成员提及重建段，恢复 @成员 与附件。
			actions.setDraft(
				entry.text,
				projectTeamDraftSegments({ draft: entry.text, draftMemberMentions: entry.memberMentions, members }),
			);
		},
		[actions, members],
	);
	const handleRemoveQueued = useCallback(
		(itemId: string) => {
			actions.removeQueuedSend(itemId);
		},
		[actions],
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
		if (queuedSends.length > 0) {
			items.push({
				kind: "team-queue",
				id: "team-queue",
				label: t("inputBar.drawer.queueLabel"),
				desc: t("inputBar.drawer.queueDesc", { count: queuedSends.length }),
				items: queuedSends.map((item) => ({ id: item.requestId, displayText: item.displayText })),
				onSendNow: handleSendQueued,
				onRecall: handleRecallQueued,
				onRemove: handleRemoveQueued,
			});
		}
		return items;
	}, [
		handleSendQueued,
		handleRecallQueued,
		handleRemoveQueued,
		interactions.sandboxPermission,
		queuedSends,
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
		placeholderTexts: [isStreaming ? t("inputBar.placeholder.thinking") : model.labels.placeholder],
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
		cardDecor,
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
				queue: t("inputBar.toolbar.queue"),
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
					<PluginComposerActions
						surface="conversation"
						cwd={teamCwd}
						draft={{
							hasDraft: !isEmpty,
							read: () => teamModelRef.current.draft,
							replace: (text) => {
								actions.setDraft(text, parseInputSegments(text).segments);
							},
						}}
					/>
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
