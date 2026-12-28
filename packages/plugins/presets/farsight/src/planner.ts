import type { PluginAiApi, PluginDesktopElement as DesktopElement } from "@astravia-org/plugin-sdk";
import { buildPlannerSystemPrompt, formatElementTable, parseCommandLine, type FarsightCommand } from "./commands";
import type { FarsightMode } from "./model";

export interface PlannerInput {
	goal: string;
	mode: FarsightMode;
	elements: readonly DesktopElement[];
	locale: string;
	signal?: AbortSignal;
}

/** 本地规划大脑：复用 Astravia 自己的 Agent 模型，把自由口语翻译为与参考同构的指令行。 */
export async function planWithAgent(ai: PluginAiApi, input: PlannerInput): Promise<FarsightCommand[] | null> {
	const systemPrompt = buildPlannerSystemPrompt(input.mode, input.locale);
	const prompt = [
		`User goal: ${input.goal}`,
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
		return commands;
	} catch {
		return null;
	}
}
