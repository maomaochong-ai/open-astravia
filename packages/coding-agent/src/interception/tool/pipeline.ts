import {
	type ModelCallFrameCompositionContext,
	type RuntimeToolDefinition,
	type RuntimeToolExecutionRequest,
	type RuntimeToolResult,
	ToolCallSupersededError,
} from "@astravia/runtime-core/kernel";
import type { ContributionRegistration, DynamicContributionCatalog } from "../contribution-catalog.js";
import type { CodingAgentToolInterceptor, ToolInterceptionAfterResult, ToolInterceptionContext } from "./contracts.js";

export function wrapRuntimeToolsWithInterceptionPipeline(
	tools: ReadonlyMap<string, RuntimeToolDefinition>,
	catalog: DynamicContributionCatalog<CodingAgentToolInterceptor>,
	frameContext?: ModelCallFrameCompositionContext,
): ReadonlyMap<string, RuntimeToolDefinition> {
	return new Map(
		[...tools].map(([name, tool]) => [name, wrapRuntimeToolWithInterceptionPipeline(tool, catalog, frameContext)]),
	);
}

function wrapRuntimeToolWithInterceptionPipeline(
	tool: RuntimeToolDefinition,
	catalog: DynamicContributionCatalog<CodingAgentToolInterceptor>,
	frameContext: ModelCallFrameCompositionContext | undefined,
): RuntimeToolDefinition {
	return {
		...tool,
		execute: (request) => executeInterceptionSnapshot(tool, request, catalog.snapshot(), frameContext),
	};
}

async function executeInterceptionSnapshot(
	tool: RuntimeToolDefinition,
	request: RuntimeToolExecutionRequest,
	interceptors: readonly ContributionRegistration<CodingAgentToolInterceptor>[],
	frameContext: ModelCallFrameCompositionContext | undefined,
): Promise<RuntimeToolResult> {
	return executeAt(0, request.input);

	async function executeAt(index: number, input: Readonly<Record<string, unknown>>): Promise<RuntimeToolResult> {
		const registration = interceptors[index];
		if (!registration) {
			// 前置拦截器可能等了很久（远程检查、用户确认），动手前再核对一次有没有新要求。
			request.throwIfSuperseded?.();
			return tool.execute({ ...request, input });
		}

		const context: ToolInterceptionContext = { tool, request, frameContext, input };
		const before = await registration.value.before?.(context);
		if (before?.block) throw new ToolInterceptionBlockedError(registration, before.block.reason);
		const effectiveInput = before?.input ?? input;
		const effectiveContext = { ...context, input: effectiveInput };
		let result: RuntimeToolResult;
		try {
			result = await executeAt(index + 1, effectiveInput);
		} catch (error) {
			throw await applyErrorInterceptor(registration, effectiveContext, before?.state, error);
		}

		let after: ToolInterceptionAfterResult | undefined;
		try {
			after = await registration.value.after?.({
				...effectiveContext,
				result,
				state: before?.state,
			});
		} catch (error) {
			throw await applyErrorInterceptor(registration, effectiveContext, before?.state, error);
		}
		if (after?.block) throw new ToolInterceptionBlockedError(registration, after.block.reason);
		return after?.result ?? result;
	}
}

async function applyErrorInterceptor(
	registration: ContributionRegistration<CodingAgentToolInterceptor>,
	context: ToolInterceptionContext,
	state: unknown,
	error: unknown,
): Promise<unknown> {
	const outcome = await registration.value.onError?.({ ...context, state, error });
	// 拦截器仍会收到通知以便收尾，但「被插话取代」不能被改写成工具故障。
	if (error instanceof ToolCallSupersededError) return error;
	return outcome && "error" in outcome ? outcome.error : error;
}

export class ToolInterceptionBlockedError extends Error {
	readonly sourceId: string;
	readonly localId: string;

	constructor(registration: ContributionRegistration<CodingAgentToolInterceptor>, reason: string) {
		super(reason);
		this.name = "ToolInterceptionBlockedError";
		this.sourceId = registration.sourceId;
		this.localId = registration.localId;
	}
}
