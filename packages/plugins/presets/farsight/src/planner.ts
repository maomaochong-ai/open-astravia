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
	type FarsightCommand,
} from "./commands";
import { parsePlannerCommandsText } from "./planner-protocol";
import type { FarsightBrowserContext } from "./browser-session";
import type { FarsightMode } from "./model";
import type { FarsightScreenTextLine } from "./screen-text";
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
	/** 当前受管浏览器页面与交互快照；存在时允许模型输出 browser_* 指令。 */
	browser?: FarsightBrowserContext;
	/** 宿主 OCR 从当前截图提取的可见文字及 0-1000 网格中心坐标。 */
	screenText?: readonly FarsightScreenTextLine[];
	/** 本轮运行之前各轮累积的屏幕/页面可见文字。 */
	observations?: readonly string[];
	/** 总结后的后续语音/文字指令：继承的上一轮目标、答案和观测。 */
	continuation?: {
		previousGoal: string;
		previousReply?: string;
		previousObservations?: readonly string[];
	};
	signal?: AbortSignal;
}

export async function planWithAgent(ai: PluginAiApi, input: PlannerInput): Promise<FarsightCommand[] | null> {
	// 没有任何元素、截图、OCR 或浏览器上下文时，模型只能凭空猜测并输出
	// “当前屏幕没有可交互元素……”之类的说明文字；直接按规划不可用处理。
	if (
		input.elements.length === 0 &&
		(input.screenText?.length ?? 0) === 0 &&
		!input.screenshotDataUrl &&
		!input.browser
	) {
		return null;
	}
	const hasScreenshot = Boolean(input.screenshotDataUrl);
	const builtinBrowser = input.browser?.kind === "builtin";
	const hasBrowser = Boolean(input.browser) && !builtinBrowser;
	const systemPrompt = buildPlannerSystemPrompt(input.mode, input.locale, {
		hasScreenshot,
		browser: hasBrowser,
		builtinBrowser,
	});
	const elementOnlySystemPrompt = buildPlannerSystemPrompt(input.mode, input.locale, {
		hasScreenshot: false,
		browser: hasBrowser,
		builtinBrowser,
	});
	const historyLines = (input.history ?? [])
		.slice(-2)
		.map((message) => `${message.role === "user" ? "User" : "Assistant"}: ${message.text}`);
	const continuationLines = input.continuation
		? [
				"",
				"Continuation context (follow-up to an earlier run; continue from it instead of starting over; do not repeat already completed actions):",
				`Earlier goal: ${input.continuation.previousGoal}`,
				...(input.continuation.previousReply
					? [`Earlier answer: ${input.continuation.previousReply.slice(0, 1500)}`]
					: []),
				...(input.continuation.previousObservations?.length
					? [
							"Earlier observations:",
							...input.continuation.previousObservations.join("\n").slice(-3000).split(/\r?\n/),
						]
					: []),
			]
		: [];
	const browserLines = input.browser
		? [
				"",
				builtinBrowser
					? "Built-in browser page (use builtin_* commands with @eN refs):"
					: "External browser page (use browser_* commands with @eN refs):",
				`URL: ${input.browser.url}${input.browser.title ? ` · ${input.browser.title}` : ""}`,
				input.browser.snapshot.slice(0, 6000),
			]
		: [];
	const screenTextLines = (input.screenText ?? [])
		.slice(0, 120)
		.map((line) => {
			const clean = line.text.replace(/"/g, '\\"').slice(0, 80);
			if (line.x === undefined || line.y === undefined) return `"${clean}"`;
			return `"${clean}" @${line.x},${line.y}${line.w ? ` (${line.w}x${line.h ?? 0})` : ""}`;
		});
	const screenTextSection =
		screenTextLines.length > 0
			? [
					"",
					"Visible screen text (OCR, 0-1000 grid; click X Y at @X,Y to target this text or a nearby control):",
					...screenTextLines,
				]
			: [];
	const observationText = (input.observations ?? []).join("\n").trim();
	const observationLines = observationText ? observationText.slice(-6000).split(/\r?\n/) : [];
	const observationSection =
		observationLines.length > 0
			? [
					"",
					"Earlier observations collected during this run (use these to summarize across scrolls/pages; current screen may only show the latest part):",
					...observationLines,
				]
			: [];
	const buildPrompt = (screenshotAttached: boolean): string =>
		[
			...(historyLines.length > 0 ? [...historyLines, ""] : []),
			...continuationLines,
			...(continuationLines.length > 0 ? [""] : []),
			`User goal: ${input.goal}${formatPlannerRoundContext(input.round, input.previousSteps, screenshotAttached)}`,
			"",
			"Interactive elements (press #N):",
			formatElementTable(input.elements),
			...screenTextSection,
			...observationSection,
			...browserLines,
		].join("\n");
	const prompt = buildPrompt(hasScreenshot);
	const textBaseRequest: PluginAiCompleteRequest = {
		systemPrompt: elementOnlySystemPrompt,
		prompt: buildPrompt(false),
		temperature: 0.1,
		maxTokens: 400,
	};
	try {
		const baseRequest: PluginAiCompleteRequest = { systemPrompt, prompt, temperature: 0.1, maxTokens: 400 };
		let result: PluginAiCompleteResult;
		let streamedText = false;
		const runOnce = async (request: PluginAiCompleteRequest): Promise<PluginAiCompleteResult> => {
			const controller = new AbortController();
			const onAbort = (): void => controller.abort();
			if (input.signal?.aborted) controller.abort();
			input.signal?.addEventListener("abort", onAbort, { once: true });
			let timer: ReturnType<typeof setTimeout> | undefined;
			const timeout = new Promise<never>((_, reject) => {
				timer = setTimeout(() => {
					controller.abort();
					reject(new Error("Planner request timed out"));
				}, 20_000);
			});
			try {
				if (typeof ai.stream === "function") {
					return await Promise.race([
						ai.stream(request, {
							signal: controller.signal,
							onTextDelta: (event) => {
								streamedText = true;
								input.onModelText?.(event.text);
							},
						}),
						timeout,
					]);
				}
				return await Promise.race([ai.complete(request), timeout]);
			} finally {
				if (timer) clearTimeout(timer);
				input.signal?.removeEventListener("abort", onAbort);
			}
		};
		try {
			result = await runOnce(
				input.screenshotDataUrl ? { ...baseRequest, images: [input.screenshotDataUrl] } : baseRequest,
			);
		} catch (error) {
			// 调用方已取消时不再重试，避免取消后仍发出纯文本回退请求。
			if (input.signal?.aborted) throw error;
			// 当前 Agent 模型可能是纯文本模型：保留元素表规划能力，退回无图请求与纯元素表提示词。
			if (!input.screenshotDataUrl) throw error;
			streamedText = false;
			result = await runOnce(textBaseRequest);
		}
		if (!streamedText && result.text) input.onModelText?.(result.text);
		let commands = parsePlannerCommandsText(result.text, input.mode);
		if (commands.length === 0 && result.text.trim()) {
			// 模型偶发输出说明文字或其它格式：重试一次并要求只输出 JSON 数组。
			// 统一使用纯文本元素表请求重试，避免带图失败回退后仍把图片或旧看屏 systemPrompt 再发一次。
			const retryPrompt = `${textBaseRequest.prompt}\n\nIMPORTANT: Your previous reply did not contain valid Farsight action JSON. Reply again with a JSON array of action objects only (for example: [{"verb":"open","target":"AppName"},{"verb":"click","element":3},{"verb":"done","text":"summary"}]). Do not use plain-text command lines, XML, DSML, markdown or tool-call markup.`;
			const retry = await runOnce({ ...textBaseRequest, prompt: retryPrompt, maxTokens: 500 });
			if (retry.text) input.onModelText?.(retry.text);
			commands = parsePlannerCommandsText(retry.text, input.mode);
		}
		// 模型可能只回了说明文字而没有可执行指令；此时按「规划不可用」处理，
		// 让调用方回退到宿主 Agent，而不是假装执行完成却什么都没做。
		return commands.length > 0 ? commands : null;
	} catch {
		return null;
	}
}
