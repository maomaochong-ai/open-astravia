import type { CodingAgentPlanReviewRequest } from "@astravia/coding-agent/function-extensions";
import type { CodingAgentGoalState } from "@astravia/coding-agent/session-extensions";
import type { BottomPanelTabViewModel } from "@astravia-org/theme-ui/bottom-panel";
import type { InputBarContextMenuViewProps, SessionDropZoneViewProps } from "@astravia-org/theme-ui/chat";
import type { SkillInfo } from "@preload/api";
import type { InputSegment } from "@shared/lib/input-tokens";
import type { AppshotAttachment } from "@shared/store/atoms";
import type { TodoItem } from "@shared/store/todo-atoms";
import type { WorkSurfaceScope } from "@shared/workspace/work-surface";
import type { ComponentProps, ComponentType, MouseEvent, ReactNode } from "react";
import type { ConnectorGridItem } from "../../hooks/useConnectorGrid";
import type { ContextRingModel } from "../../hooks/useContextRingModel";
import type { QueueRecallTarget } from "../../hooks/useQueueCardModel";
import type { StartNewSessionGoal } from "../../services/goal-mode-entry";
import type { AtPanelItem, AtPanelSelection } from "../AtPanel";
import type { ExecutionModeSelectorViewProps } from "../execution-mode-selector/types";
import type { McpElicitationPanel } from "../McpElicitationPanel";
import type { QuestionPanel } from "../QuestionPanel";
import type { InputActionBarModel } from "../useInputActionBarModel";
import type { ActiveActionCapsule } from "./ActiveActionCapsules";
import type { TriggerMatch } from "./editor/tokens/trigger";

export interface InputBarCardDecorProps {
	readonly topConnected: boolean;
}

export interface ConnectedInputBarProps {
	onSend: (overrideText?: string, context?: SendInteractionContext) => Promise<void>;
	onAbort: () => Promise<void>;
	onSendQueued?: (runtimeId: string, id: string) => void;
	/** 已有会话与消息列同宽；新建会话保持与 hero、选项行一致的紧凑宽度。 */
	contentWidth?: InputBarContentWidth;
	/**
	 * 当无 activeSession 但仍希望放行输入与发送时（例如 NewSessionPage），
	 * 把该项目的 cwd 传进来：InputBar 把它视为「有会话」、@ 文件面板用它作为根目录。
	 */
	cwdOverride?: string;
	/** Bottom-panel state is scoped by the host surface, not inferred from the active Conversation. */
	workSurface?: WorkSurfaceScope | null;
	/**
	 * 命令区展开 / 收起时回调。命令区向上生长，宿主可以据此腾出空间
	 * （新会话页把整条输入栏下移，避免下方留白过大）。
	 */
	onExpandedChange?: (expanded: boolean) => void;
	/**
	 * 发送前还有一步准备工作在跑（新会话页要先把待创建的项目落盘）。
	 * 输入内容保持可编辑，发送按钮就地展开成带文案的胶囊并拒绝重复点击。
	 */
	sendPending?: { readonly label: string };
	/** 工具栏左侧紧跟命令按钮（分隔线之后）的宿主扩展动作，例如新会话页的分支选择。 */
	toolbarLeading?: ReactNode;
	/** 画在输入框卡片内部、内容之下的宿主装饰（例如新会话页的冬季积雪）；命令区接上卡片顶边时 topConnected 为真。 */
	cardDecor?: ComponentType<InputBarCardDecorProps>;
	/** 新会话没有 runtimeId 时，由页面 Connector 负责先创建 Session 再启动目标。 */
	startNewSessionGoal?: StartNewSessionGoal;
}

export interface ControlledInputBarProps {
	readonly model: InputBarModel;
	readonly children?: ReactNode;
}

export type InputBarProps = ControlledInputBarProps;

export interface SendInteractionContext {
	interactionId?: string;
	/** 用户发送意图；未指定时沿用普通 followUp。 */
	streamingBehavior?: "steer" | "followUp";
}

export interface InputBarLabels {
	capsule: {
		removeDefault: string;
		removeImage: string;
		removeTooltip: (path: string) => string;
		/** 多个 input action 折叠成一枚胶囊时的文案，如「3 个插件」。 */
		activeGroup: (count: number) => string;
	};
	permission: {
		deny: string;
		allow: string;
		allowSession: string;
	};
	toolbar: {
		add: string;
		skills: string;
		addTooltip: string;
		addImage: string;
		attachFile: string;
		queue: string;
	};
}

export interface SandboxPermissionRequestModel {
	title: string;
	message: string;
	sensitive?: boolean;
	onConfirm: () => void;
	onCancel: () => void;
	onAllowSession?: () => void;
}

export type InputBarDrawerItem =
	| {
			kind: "sandbox-permission";
			id: string;
			label: string;
			desc: string;
			pulsing: boolean;
			request: SandboxPermissionRequestModel;
	  }
	| {
			kind: "queue";
			id: string;
			label: string;
			desc: string;
			/** abort/error 后队列暂停时脉冲提醒。 */
			pulsing?: boolean;
			runtimeId: string;
			onSendNow: (id: string) => void;
			/** 撤回内容的落地处；不传则写回全局输入框（普通会话）。 */
			recallTarget?: QueueRecallTarget;
	  }
	| {
			/** 团队会话队列：读本地 outbox，不走 kernel 队列。 */
			kind: "team-queue";
			id: string;
			label: string;
			desc: string;
			pulsing?: boolean;
			items: readonly { id: string; displayText: string }[];
			onSendNow: (id: string) => void;
			onRecall: (id: string) => void;
			onRemove: (id: string) => void;
	  };

/** 输入卡片下方的待办条；无待办时为 null。 */
export interface InputBarTodoModel {
	items: readonly TodoItem[];
	/** 打开活动面板的待办页。 */
	onOpenPanel: () => void;
}

/** 输入框下沿的目标摘要；目标真相仍由 Runtime 持有。 */
export interface InputBarGoalModel {
	readonly state: CodingAgentGoalState;
	readonly busy: boolean;
	readonly onPause: () => Promise<boolean>;
	readonly onResume: () => Promise<boolean>;
	readonly onClear: () => Promise<boolean>;
}

export interface SpeechInputModel {
	visible: boolean;
	active: boolean;
	disabled: boolean;
	title: string;
	statusText: string | null;
	onToggle: () => void;
}

export type InputBarContentWidth = "compact" | "message";

export interface InputBarCommandModel {
	/** 输入动作与命令面板共享同一模型，避免面板与激活胶囊各自维护状态。 */
	readonly inputActions?: InputActionBarModel;
	readonly slashOpen: boolean;
	readonly slashVisible: boolean;
	readonly slashFilter: string;
	readonly atOpen: boolean;
	readonly atFilter: string;
	/** Extra @ candidates supplied by the connector (for example Team members). */
	readonly atItems?: readonly AtPanelItem[];
	readonly onTriggerChange: (trigger: TriggerMatch | null) => void;
	readonly onSlashClose: () => void;
	readonly onSlashSelect: (skill: SkillInfo, icon?: string) => void;
	readonly allowCompaction?: boolean;
	readonly onConnectorSelect: (connector: ConnectorGridItem) => void;
	readonly onAtClose: () => void;
	readonly onAtSelect: (selection: AtPanelSelection) => void;
	readonly onOpen: () => void;
}

export type InputBarLeadingTool = {
	readonly kind: "execution-mode";
	readonly model: ExecutionModeSelectorViewProps;
};
export type InputBarTrailingTool = {
	readonly kind: "context-usage";
	readonly model: ContextRingModel;
	/** Optional composition slot for hosts that need to extend the context ring. */
	readonly render?: (model: ContextRingModel) => ReactNode;
};

export interface InputBarModel {
	/** 宿主传入的卡片装饰，原样透给卡片。 */
	cardDecor?: ComponentType<InputBarCardDecorProps>;
	contentWidth: InputBarContentWidth;
	dropZone: Omit<SessionDropZoneViewProps, "children" | "className">;
	isStreaming: boolean;
	/** 宿主传入的发送前准备态，原样透给发送按钮。 */
	sendPending?: { readonly label: string };
	pendingQuestion: ComponentProps<typeof QuestionPanel>["pending"] | undefined;
	pendingMcpElicitation: ComponentProps<typeof McpElicitationPanel>["request"] | undefined;
	/** exit_plan_mode 提交的计划在等用户审批；不支持计划模式的 Connector 不提供。 */
	pendingPlanReview?: CodingAgentPlanReviewRequest;
	/** 输入卡片上方的图片缩略图行；label 与文本流里的「图 N」胶囊同源。 */
	imageAttachments: ReadonlyArray<{ path: string; name: string; url: string; label: string }>;
	/** 已激活的 input action；全量开关在命令面板里，这里只留激活提示。 */
	activeActions: readonly ActiveActionCapsule[];
	appshotAttachment: AppshotAttachment | null;
	hasSession: boolean;
	canSend: boolean;
	isEmpty: boolean;
	/** 输入框无任何字符（含空格）时展示覆盖层 placeholder；与原生行为一致 */
	showPlaceholder: boolean;
	hasCapsules: boolean;
	effectiveCwd: string;
	/** 空输入时展示的占位文案；多条时垂直轮播 */
	placeholderTexts: readonly string[];
	/** 是否对 placeholderTexts 做自动上下切换（suggestion/thinking 等为 false） */
	placeholderRotating: boolean;
	isFocused: boolean;
	/** 普通会话可装配命令面板；不支持命令的 Connector 不创建空模型。 */
	commands?: InputBarCommandModel;
	drawerItems: InputBarDrawerItem[];
	drawerActiveTab: string | null;
	/** 输入卡片外部下方的待办条。 */
	todo: InputBarTodoModel | null;
	/** 输入卡片外部下方的当前目标摘要；点击后就地展开详情 Popover。 */
	goal: InputBarGoalModel | null;
	/**
	 * 底部面板缩起时排在待办条右侧的 tab pill。
	 * 只传数据不传节点：视觉由 theme-ui 的 `BottomPanelPillsView` 统一提供。
	 */
	bottomPanelPills: InputBarBottomPanelPillsModel | null;
	/** Windows 本地流式语音输入；其他平台不渲染入口。 */
	speechInput: SpeechInputModel | null;
	hasPromptAttachment: boolean;
	promptAttachmentIcon?: string;
	/** 拥有者插件的原色图标地址；徽标优先用它，认来源比认形状快。 */
	promptAttachmentIconUrl?: string;
	promptAttachmentLabel?: string;
	/** 逐条渲染的条目名；插件没给 `labels` 时就是 `[promptAttachmentLabel]`。 */
	promptAttachmentLabels?: string[];
	/** Latest user message replacement pending (applied on send). */
	pendingMessageEdit: boolean;
	pendingEditHint: string;
	cancelPendingEditLabel: string;
	/** 输入区右键剪切/复制/粘贴菜单；关闭时为 null。 */
	contextMenu: InputBarContextMenuViewProps | null;
	editor: {
		readonly namespace: string;
		readonly value?: string;
		readonly segments?: readonly InputSegment[];
		readonly history?: readonly string[];
		readonly onValueChange?: (value: string, segments?: readonly InputSegment[]) => void;
		readonly persistenceId?: string | null;
		/** 输入框所属项目；远程项目里从本机粘贴的文件要先复制进会话缓存。 */
		readonly cwd?: string | null;
	};
	/** Team @ 指定成员：工具栏里的 @ 入口 + 选择面板，未选中时由负责人兜底。 */
	routing?: {
		readonly labels: {
			/** 未选中任何成员时的 @ 图标提示。 */
			readonly trigger: string;
			readonly title: string;
			readonly hint: string;
			readonly empty: string;
			readonly clear: string;
			/** 已选中时的胶囊提示，如「已指定 2 位成员」。 */
			readonly selected: (count: number) => string;
		};
		readonly participants: readonly {
			readonly id: string;
			readonly name: string;
			readonly avatar?: string;
			readonly blueprintId: string;
			readonly badgeLabel?: string;
			/** Visible status text for Team member activity (for example, "Replying"). */
			readonly statusLabel?: string;
			readonly selected: boolean;
			readonly status: "idle" | "working" | "error";
			readonly onSelect: () => void;
		}[];
	};

	/** 工具栏按真实组成项装配，避免用 showX/capability 布尔值扩展产品分支。 */
	leadingTools: readonly InputBarLeadingTool[];
	trailingTools: readonly InputBarTrailingTool[];
	sendBehavior: "direct" | "queueable";
	labels: InputBarLabels;
	actions: {
		setFocused: (focused: boolean) => void;
		setDrawerActiveTab: (tabId: string | null) => void;
		/** 回车键；返回 true 表示已当作发送处理，编辑器不再插换行。 */
		handleEnter: (event?: KeyboardEvent) => boolean;
		/** 输入区内的附加键盘入口（如切换计划模式）；返回 true 表示已处理。 */
		handleKeyDown?: (event: KeyboardEvent) => boolean;
		handleContextMenu: (e: MouseEvent<HTMLDivElement>) => void;
		/** 从文本流里删掉该图片的 token（缩略图行的 × 按钮）。 */
		removeImage: (path: string) => void;
		openImagePreview: (index: number) => void;
		removePromptAttachment: () => void;
		removeAppshot: () => void;
		handleSelectImages: () => Promise<void>;
		handleSelectFiles: () => Promise<void>;
		handleSend: () => void;
		/** 引导会话：把当前输入以 steer 注入正在进行的回合，不排队也不中断模型。 */
		handleGuide: () => void;
		handleAbort: () => Promise<void>;
		cancelPendingEdit: () => void;
	};
}

export interface InputBarViewClassNames {
	root?: string;
	stack?: string;
	card?: string;
	cardContent?: string;
	capsules?: string;
	editorWrap?: string;
	toolbar?: string;
}

export interface InputBarViewProps {
	/** Toolbar composition supplied by the conversation connector. */
	children?: ReactNode;
	model: InputBarModel;
	className?: string;
	classNames?: InputBarViewClassNames;
}

export interface InputBarBottomPanelPillsModel {
	readonly pills: readonly BottomPanelTabViewModel[];
	/** 这一组 pill 的可访问名称。 */
	readonly groupLabel: string;
	/** 点 pill：展开底部面板并激活那个 tab。 */
	readonly onSelect: (tabId: string) => void;
}
