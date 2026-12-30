import type { PluginAiApi, PluginDesktopElement as DesktopElement } from "@astravia-org/plugin-sdk";
import {
	buildPlannerSystemPrompt,
	formatElementTable,
	formatPlannerRoundContext,
	parseCommandLine,
	type FarsightCommand,
} from "./commands";
import type { FarsightMode } from "./model";
import type { PlannerHistoryMessage } from "./vision-planner";

export interface PlannerInput {
	goal: string;
	mode: FarsightMode;
	elements: readonly DesktopElement[];
	locale: string;
	/** 最近两轮对话，用于跨轮指代消解。 */
	history?: readonly PlannerHistoryMessage[];
	/** 当前轮次（1 起）；跨页多步操作会触发新一轮截图规划。 */
	round?: number;
	/** 之前各轮已执行的动作描述。 */
	previousSteps?: readonly string[];
	signal?: AbortSignal;
}

/** 本地规划大脑：复用 Astravia 自己的 Agent 模型，把自由口语翻译为与参考同构的指令行。 */
export async function planWithAgent(ai: PluginAiApi, input: PlannerInput): Promise<FarsightCommand[] | null> {
	const systemPrompt = buildPlannerSystemPrompt(input.mode, input.locale);
	const historyLines = (input.history ?? [])
		.slice(-2)
		.map((message) => `${message.role === "user" ? "User" : "Assistant"}: ${message.text}`);
	const prompt = [
		...(historyLines.length > 0 ? [...historyLines, ""] : []),
		`User goal: ${input.goal}${formatPlannerRoundContext(input.round, input.previousSteps)}`,
		"",
		"Interactive elements (press #N):",
		formatElementTable(input.elements),
	].join("\n");
	try {
		const result = await ai.complete({ systemPrompt, prompt, temperature: 0.1, maxTokens: 400 });
		const commands: FarsightCommand[] = [];
		for (const line of result.text.split(/\r?\n/)) {
			const command = parseCommandLine(line, input.mode);
			if (command) commands.push(command);
		}
		// 模型可能只回了说明文字而没有可执行指令行；此时按「规划不可用」处理，
		// 让调用方回退到宿主 Agent，而不是假装执行完成却什么都没做。
		return commands.length > 0 ? commands : null;
	} catch {
		return null;
	}
}
