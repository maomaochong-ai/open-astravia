import type {
	AgentFeatureDefinition,
	ModelCallContribution,
	ModelCallContributionProvider,
} from "@astravia/runtime-core/kernel";
import type { CodingAgentRuntimeToolRegistration } from "../../runtime-contracts/index.js";
import { CODING_AGENT_MODEL_TOOL_ORDER } from "../../tool-policy/model-tool-order.js";
import type { CodingAgentTodoRuntime } from "./contracts.js";
import { renderTodoInstructions, TODO_INSTRUCTION_ID, TODO_INSTRUCTION_PRIORITY } from "./todo-instructions.js";
import { createTodoToolRegistration, type TodoToolInput } from "./tool/index.js";

export function createCodingAgentTodoRuntimeToolRegistration(
	runtime: CodingAgentTodoRuntime,
): CodingAgentRuntimeToolRegistration<TodoToolInput> {
	const registration = createTodoToolRegistration({
		getTodoStore: () => runtime,
		modelOrder: CODING_AGENT_MODEL_TOOL_ORDER.todo,
	});
	return {
		...registration,
		tool: {
			...registration.tool,
			async execute(request) {
				const result = await registration.tool.execute(request);
				await runtime.flush();
				return result;
			},
		},
	};
}

export function createCodingAgentTodoRuntimeFeature(
	runtime: CodingAgentTodoRuntime,
	registration: CodingAgentRuntimeToolRegistration<TodoToolInput>,
): AgentFeatureDefinition {
	const createProvider = (): ModelCallContributionProvider => {
		// Turn 局部：只在该 Turn 首次模型调用前判定一次，避免 Turn 中途的模型调用
		// 把正在使用的计划清掉。
		let turnBound = false;
		return {
			id: "coding-agent.todo",
			bindForTurn: () => createProvider(),
			async contribute(context): Promise<ModelCallContribution> {
				context.signal.throwIfAborted();
				if (!turnBound) {
					turnBound = true;
					// 只有带用户消息的 Turn 才算「新的一轮」；续跑与自动继续没有 input。
					if (context.input) clearStalePlan(runtime);
				}
				const items = runtime.readItems();
				return {
					tools: [registration.tool],
					...(items.length > 0
						? {
								instructions: [
									{
										id: TODO_INSTRUCTION_ID,
										content: renderTodoInstructions(items),
										priority: TODO_INSTRUCTION_PRIORITY,
									},
								],
							}
						: {}),
				};
			},
		};
	};
	return {
		id: "coding-agent.todo",
		async prepare(context) {
			context.signal.throwIfAborted();
			return {
				async contribute(contributionContext) {
					contributionContext.signal.throwIfAborted();
					return { modelCallProviders: [createProvider()] };
				},
				async dispose() {},
			};
		},
	};
}

/**
 * 新用户回合开始时清空上一轮遗留的普通清单：全部完成、进行到一半或被取消的旧计划
 * 都不该继续挂在输入框下方，否则新任务会看起来仍在执行旧待办。
 *
 * 场景锁定的清单由 runtime.clear() 拒绝，仍由宿主维护并按原规则保留。
 */
function clearStalePlan(runtime: CodingAgentTodoRuntime): void {
	if (runtime.readItems().length === 0) return;
	// 子代理/工作流首轮带有外部预置的初始待办时，应保留到第一轮执行完再清。
	if (runtime.consumeInitialPlan?.()) return;
	runtime.clear();
}
