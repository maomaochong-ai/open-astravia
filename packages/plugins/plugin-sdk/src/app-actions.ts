import type { PluginJsonSchema } from "./agent.js";
import type { Disposable } from "./disposable.js";

export type PluginAppActionEffect = "read" | "write" | "execute";

/** Model-facing routing guidance, not authorization or an execution policy. */
export interface PluginAppActionUsage {
	target: string;
	useWhen: string;
	avoidWhen: string;
	alternatives: string;
}

export interface PluginAppActionExample<TInput = unknown> {
	description: string;
	input: TInput;
}

export interface PluginAppActionHandlerContext<TInput = unknown> {
	invocationId: string;
	plugin: {
		id: string;
		actionId: string;
	};
	input: TInput;
	signal: AbortSignal;
}

export type PluginAppActionHandler<TInput = unknown> = (
	context: PluginAppActionHandlerContext<TInput>,
) => unknown | Promise<unknown>;

export type PluginAppActionReadyHandler<TInput = unknown> = (
	context: PluginAppActionHandlerContext<TInput>,
) => void | Promise<void>;

/** 插件 Action 向宿主返回稳定错误码与可序列化详情。 */
export class PluginAppActionError extends Error {
	readonly code: string;
	readonly details?: unknown;

	constructor(code: string, message: string, details?: unknown) {
		super(message);
		this.name = "PluginAppActionError";
		this.code = code;
		this.details = details;
	}
}

export interface PluginAppActionApprovalPresentation {
	id: string;
	title: string;
	description: string;
}

export interface PluginAppActionApproval {
	/** 默认使用的宿主审批界面。 */
	defaultPresentation: string;
	/** 可用的宿主审批界面；仅官方插件可以声明。 */
	presentations: PluginAppActionApprovalPresentation[];
	/** 根据 input.operation 自动选择审批界面，不要求 Agent 传 approvalUi。 */
	presentationByOperation?: Record<string, string>;
	/** 某 operation 明确允许的附加审批界面；宿主仍会拒绝未列出的调用方选择。 */
	alternativePresentationsByOperation?: Record<string, string[]>;
}

export interface PluginAppActionRegistration<TInput = unknown> {
	/** 插件内局部 id；宿主公开为 `plugin.<pluginId>.<id>`。 */
	id: string;
	/** 可信官方插件可指定稳定公共 id；若 id 已被占用则后到者忽略（先注册为准）。 */
	publicId?: string;
	/**
	 * 授权弹窗与搜索结果里的名称。可写成 `%key%`，宿主按当前界面语言查本插件的语言包，
	 * 切换语言无需重新注册（需要宿主 0.6.53 及以上；更早的宿主原样显示）。
	 */
	title: string;
	/** 一句话说明，同样出现在授权弹窗里；`%key%` 规则同 {@link title}。 */
	summary: string;
	description?: string;
	/** Returned by search and describe; exclusions are never positive search terms. */
	usage?: PluginAppActionUsage;
	keywords?: string[];
	effect: PluginAppActionEffect;
	/** 官方插件可引用宿主已有审批界面；不能关闭 effect 对应的审批。 */
	approval?: PluginAppActionApproval;
	inputSchema: PluginJsonSchema;
	examples?: PluginAppActionExample<TInput>[];
	timeoutMs?: number;
	/**
	 * 已配对的手机可经远程控制（`action.run`）调用。仅限 `effect: "read"`；
	 * 旧宿主忽略此字段，手机端只在桌面声明 `actions` 能力时才会调用。
	 */
	remote?: boolean;
	/** 审批前业务就绪校验；失败时不会向用户弹出审批。 */
	assertReady?: PluginAppActionReadyHandler<TInput>;
	handler: PluginAppActionHandler<TInput>;
}

export interface PluginAppActionsApi {
	register<TInput = unknown>(registration: PluginAppActionRegistration<TInput>): Disposable;
}
