import type { PluginDesktopElement as DesktopElement } from "@astravia-org/plugin-sdk";
import { buildPlannerSystemPrompt, formatElementTable, parseCommandLine, type FarsightCommand } from "./commands";
import type { FarsightMode } from "./model";

export interface VisionPlanInput {
	screenshotDataUrl: string;
	elements: readonly DesktopElement[];
	goal: string;
	mode: FarsightMode;
	locale: string;
	/** 设置的看屏模型 spec。 */
	visionModel: string;
	fetchImpl?: typeof fetch;
	signal?: AbortSignal;
}

export interface VisionEndpoint {
	endpoint: string;
	model: string;
}

const BUILTIN_VLM_ENDPOINT = "http://127.0.0.1:8086/v1/chat/completions";
const BUILTIN_VLM_MODEL = "qwen2.5-vl-7b";
const OLLAMA_ENDPOINT = "http://127.0.0.1:11434/v1/chat/completions";
const OLLAMA_MODEL = "qwen2.5vl:7b";

/** 看屏模型 spec → 本地 OpenAI 兼容端点（零云端）。 */
export function resolveVisionEndpoint(visionModel: string): VisionEndpoint {
	if (visionModel.startsWith("local-ollama")) {
		return { endpoint: OLLAMA_ENDPOINT, model: OLLAMA_MODEL };
	}
	if (visionModel.startsWith("builtin-local")) {
		return { endpoint: BUILTIN_VLM_ENDPOINT, model: BUILTIN_VLM_MODEL };
	}
	return { endpoint: BUILTIN_VLM_ENDPOINT, model: BUILTIN_VLM_MODEL };
}

function isDataImageUrl(value: string): boolean {
	return /^data:image\/(png|jpeg|webp);base64,/i.test(value);
}

/** 从 OpenAI 兼容 SSE 行里累积文本增量。 */
function extractDelta(line: string): string | null {
	const trimmed = line.trim();
	if (!trimmed.startsWith("data:")) return null;
	const payload = trimmed.slice(5).trim();
	if (!payload || payload === "[DONE]") return null;
	try {
		const parsed = JSON.parse(payload) as {
			choices?: Array<{ delta?: { content?: string }; message?: { content?: string } }>;
		};
		const choice = parsed.choices?.[0];
		return choice?.delta?.content ?? choice?.message?.content ?? "";
	} catch {
		return null;
	}
}

/**
 * 本地视觉看屏：把「截图 + 元素表」发给本地 VLM（内置 Qwen2.5-VL 或本机 Ollama），
 * 流式累积指令行，结束后按当前模式解析（Guide 只读沙箱由 parseCommandLine 强制）。
 * 服务不可达或输出无法解析时返回 null，由调用方回退到 Agent 规划路径。
 */
export async function planWithLocalVision(input: VisionPlanInput): Promise<FarsightCommand[] | null> {
	if (!isDataImageUrl(input.screenshotDataUrl)) return null;
	const fetchImpl = input.fetchImpl ?? globalThis.fetch;
	if (typeof fetchImpl !== "function") return null;
	const { endpoint, model } = resolveVisionEndpoint(input.visionModel);
	const systemPrompt = buildPlannerSystemPrompt(input.mode, input.locale);
	const userPrompt = `Goal: ${input.goal}\n\nVisible elements (0-1000 grid):\n${formatElementTable(input.elements)}`;

	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), 20_000);
	const onAbort = (): void => controller.abort();
	if (input.signal) {
		if (input.signal.aborted) controller.abort();
		else input.signal.addEventListener("abort", onAbort, { once: true });
	}

	try {
		const response = await fetchImpl(endpoint, {
			method: "POST",
			headers: { "content-type": "application/json" },
			signal: controller.signal,
			body: JSON.stringify({
				model,
				stream: true,
				temperature: 0.1,
				max_tokens: 420,
				messages: [
					{ role: "system", content: systemPrompt },
					{
						role: "user",
						content: [
							{ type: "text", text: userPrompt },
							{ type: "image_url", image_url: { url: input.screenshotDataUrl } },
						],
					},
				],
			}),
		});
		if (!response.ok) return null;

		let accumulated = "";
		const contentType = response.headers.get("content-type") ?? "";
		if (response.body && contentType.includes("text/event-stream")) {
			const reader = response.body.getReader();
			const decoder = new TextDecoder();
			let buffer = "";
			for (;;) {
				const { done, value } = await reader.read();
				if (done) break;
				buffer += decoder.decode(value, { stream: true });
				let newline = buffer.indexOf("\n");
				while (newline !== -1) {
					const line = buffer.slice(0, newline);
					buffer = buffer.slice(newline + 1);
					const delta = extractDelta(line);
					if (delta) accumulated += delta;
					newline = buffer.indexOf("\n");
				}
			}
			const delta = extractDelta(buffer);
			if (delta) accumulated += delta;
		} else {
			const body = (await response.json()) as {
				choices?: Array<{ message?: { content?: string }; delta?: { content?: string } }>;
			};
			accumulated = body.choices?.[0]?.message?.content ?? body.choices?.[0]?.delta?.content ?? "";
		}

		const commands: FarsightCommand[] = [];
		for (const line of accumulated.split(/\r?\n/)) {
			const command = parseCommandLine(line, input.mode);
			if (command) commands.push(command);
		}
		return commands.length > 0 ? commands : null;
	} catch {
		return null;
	} finally {
		clearTimeout(timeout);
		input.signal?.removeEventListener("abort", onAbort);
	}
}
