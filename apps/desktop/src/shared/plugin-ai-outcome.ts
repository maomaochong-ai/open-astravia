import type { PluginAiErrorCode } from "@astravia-org/plugin-sdk";

export interface PluginAiModelFailure {
	readonly code: PluginAiErrorCode;
	readonly modelKey?: string;
	readonly provider?: string;
}

/**
 * 插件 AI 请求跨进程的结果。Electron 的 invoke 只会把错误的文字带过去，错误码会丢，
 * 所以用户能自己解决的模型配置问题作为数据返回，其余错误照常抛出。
 */
export type PluginAiOutcome<Value> =
	| { readonly ok: true; readonly value: Value }
	| { readonly ok: false; readonly failure: PluginAiModelFailure };
