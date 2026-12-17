import type {
	AgentFeatureDefinition,
	ContextProvider,
	ModelCallContributionProvider,
} from "@astravia/runtime-core/kernel";
import type { CodingAgentRuntimeToolRegistration } from "../../runtime-contracts/index.js";
import type { CodingAgentGoalSnapshot, CodingAgentGoalState } from "./contracts.js";
import { GOAL_INSTRUCTION_ID, renderGoalInstructions } from "./goal-instructions.js";
import type { CodingAgentGoalRuntime } from "./goal-runtime.js";

const GOAL_INSTRUCTION_PRIORITY = 950;

type RetainedGoalInstruction = CodingAgentGoalState;

function readActiveGoalInstruction(goal: CodingAgentGoalSnapshot): RetainedGoalInstruction | undefined {
	return goal?.status === "active" ? goal : undefined;
}

export function createCodingAgentGoalFeature(
	runtime: CodingAgentGoalRuntime,
	registrations: readonly CodingAgentRuntimeToolRegistration[],
	now: () => number,
): AgentFeatureDefinition {
	const tools = registrations.map(({ tool }) => tool);
	const startupContext: ContextProvider = {
		id: "coding-agent.goal-start",
		async provide(input, signal) {
			signal.throwIfAborted();
			if (input.input || runtime.readState()?.status !== "active") return [];
			// Continue has no user input; provide a transient trigger even when history is empty.
			return [
				{
					role: "user",
					content: "Begin working toward the active goal defined in the system instructions.",
					timestamp: now(),
				},
			];
		},
	};
	const createProvider = (boundForTurn: boolean): ModelCallContributionProvider => {
		// 同一 Turn 内 update_goal 把目标转为结束/暂停后，收尾总结请求继续保留原提示块，
		// 避免整段对话历史的提示词前缀缓存失效；下一 Turn 或目标被清除后不再注入。
		let retainedGoal = boundForTurn ? readActiveGoalInstruction(runtime.readState()) : undefined;
		return {
			id: "coding-agent.goal",
			bindForTurn: () => createProvider(true),
			async contribute(context) {
				context.signal.throwIfAborted();
				const goal = runtime.readState();
				const activeGoal = readActiveGoalInstruction(goal);
				if (activeGoal && boundForTurn) retainedGoal = activeGoal;
				const instructionGoal =
					activeGoal ??
					(boundForTurn && retainedGoal && goal?.goalId === retainedGoal.goalId ? retainedGoal : undefined);
				return {
					tools,
					...(instructionGoal
						? {
								instructions: [
									{
										id: GOAL_INSTRUCTION_ID,
										content: renderGoalInstructions(instructionGoal),
										priority: GOAL_INSTRUCTION_PRIORITY,
									},
								],
							}
						: {}),
				};
			},
		};
	};
	return {
		id: "coding-agent.goal",
		async prepare(context) {
			context.signal.throwIfAborted();
			return {
				async contribute(contributionContext) {
					contributionContext.signal.throwIfAborted();
					return { modelCallProviders: [createProvider(false)], contextProviders: [startupContext] };
				},
				async dispose() {},
			};
		},
	};
}
