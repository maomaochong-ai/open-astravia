import { CapabilityError, type CapabilityErrorCode } from "@astravia-org/capability-sdk";
import type { PluginAiModelFailure, PluginAiOutcome } from "../../shared/plugin-ai-outcome.js";

/** 请求还没发给服务商就能确定的模型配置问题，用户改设置即可解决。 */
export class AiModelConfigurationError extends CapabilityError {
	constructor(
		code: CapabilityErrorCode,
		message: string,
		readonly failure: PluginAiModelFailure,
	) {
		super(code, message, undefined, { ...failure });
	}
}

export async function settlePluginAiRequest<Value>(run: () => Promise<Value>): Promise<PluginAiOutcome<Value>> {
	try {
		return { ok: true, value: await run() };
	} catch (error) {
		if (error instanceof AiModelConfigurationError) return { ok: false, failure: error.failure };
		throw error;
	}
}
