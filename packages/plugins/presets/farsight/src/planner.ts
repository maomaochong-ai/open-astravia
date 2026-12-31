import type {
	PluginAiApi,
	PluginAiCompleteRequest,
	PluginAiCompleteResult,
	PluginDesktopElement as DesktopElement,
} from "@astravia-org/plugin-sdk";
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
	/** 当前窗口截图；宿主模型支持图片时随请求发送，不支持则自动退回元素表。 */
	screenshotDataUrl?: string;
	/** 模型流式输出：每次回调都是当前轮累计文本。 */
	onModelText?: (text: string) => void;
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
		const baseRequest: PluginAiCompleteRequest = { systemPrompt, prompt, temperature: 0.1, maxTokens: 400 };
		let result: PluginAiCompleteResult;
		let streamedText = false;
		const runOnce = async (request: PluginAiCompleteRequest): Promise<PluginAiCompleteResult> => {
			if (typeof ai.stream === "function") {
				return ai.stream(request, {
					signal: input.signal,
					onTextDelta: (event) => {
						streamedText = true;
						input.onModelText?.(event.text);
					},
				});
			}
			return ai.complete(request);
		};
		try {
			result = await runOnce(
				input.screenshotDataUrl ? { ...baseRequest, images: [input.screenshotDataUrl] } : baseRequest,
			);
		} catch (error) {
			// 当前 Agent 模型可能是纯文本模型：保留元素表规划能力，退回无图请求。
			if (!input.screenshotDataUrl) throw error;
			result = await runOnce(baseRequest);
		}
		if (!streamedText && result.text) input.onModelText?.(result.text);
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
