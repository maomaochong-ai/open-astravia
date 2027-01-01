import { describe, expect, it } from "vitest";
import {
	OLLAMA_TAGS_ENDPOINT,
	parseOllamaVisionModels,
	planWithLocalVision,
	probeOllamaVisionModels,
	resolveVisionEndpoint,
	usesLocalVisionEndpoint,
} from "../src/vision-planner";

const image = "data:image/jpeg;base64,AAAA";
const elements = [{ n: 0, role: "button", name: "发送", x: 100, y: 100, w: 80, h: 32 }];

function sseResponse(lines: string[]): Response {
	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			const encoder = new TextEncoder();
			for (const line of lines) controller.enqueue(encoder.encode(line));
			controller.close();
		},
	});
	return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

describe("resolveVisionEndpoint", () => {
	it("maps model specs to local loopback endpoints only", () => {
		expect(resolveVisionEndpoint("builtin-local:qwen2.5-vl-7b")).toEqual({
			endpoint: "http://127.0.0.1:8086/v1/chat/completions",
			model: "qwen2.5-vl-7b",
		});
		expect(resolveVisionEndpoint("local-ollama")).toEqual({
			endpoint: "http://127.0.0.1:11434/v1/chat/completions",
			model: "qwen2.5vl:7b",
		});
	});

	it("maps local-custom specs to the configured custom local endpoint", () => {
		expect(
			resolveVisionEndpoint(
				"local-custom:qwen2.5vl:7b",
				"http://127.0.0.1:9000/v1/chat/completions",
			),
		).toEqual({
			endpoint: "http://127.0.0.1:9000/v1/chat/completions",
			model: "qwen2.5vl:7b",
		});
		expect(resolveVisionEndpoint("local-custom:qwen2.5vl:7b", "not-a-url")).toBeNull();
		expect(usesLocalVisionEndpoint("local-custom:qwen2.5vl:7b")).toBe(true);
	});
});

describe("Ollama vision model detection", () => {
	it("filters vision-capable models from /api/tags and probes the local endpoint", async () => {
		expect(
			parseOllamaVisionModels({
				models: [
					{ name: "qwen2.5vl:7b" },
					{ model: "llama3:8b" },
					{ name: "llava:13b" },
					{ name: "qwen2.5vl:7b" },
					{ name: "minicpm-v" },
				],
			}),
		).toEqual(["llava:13b", "minicpm-v", "qwen2.5vl:7b"]);
		expect(parseOllamaVisionModels(null)).toEqual([]);
		let requested = "";
		const fetchImpl = (async (url: string | URL | Request) => {
			requested = String(url);
			return new Response(JSON.stringify({ models: [{ name: "qwen2.5vl:7b" }, { name: "embeddinggemma" }] }), {
				status: 200,
			});
		}) as typeof fetch;
		expect(await probeOllamaVisionModels(fetchImpl)).toEqual(["qwen2.5vl:7b"]);
		expect(requested).toBe(OLLAMA_TAGS_ENDPOINT);
		const failing = (async () => {
			throw new Error("offline");
		}) as unknown as typeof fetch;
		expect(await probeOllamaVisionModels(failing, 50)).toEqual([]);
	});

	it("uses the model suffix in local-ollama specs", () => {
		expect(resolveVisionEndpoint("local-ollama:qwen2.5vl:7b")).toEqual({
			endpoint: "http://127.0.0.1:11434/v1/chat/completions",
			model: "qwen2.5vl:7b",
		});
		expect(resolveVisionEndpoint("local-ollama")).toEqual({
			endpoint: "http://127.0.0.1:11434/v1/chat/completions",
			model: "qwen2.5vl:7b",
		});
	});

	it("routes host-agent and provider specs to the host planner instead of a local endpoint", async () => {
		expect(resolveVisionEndpoint("host-agent")).toBeNull();
		expect(resolveVisionEndpoint("provider:openai:gpt-4o")).toBeNull();
		expect(usesLocalVisionEndpoint("host-agent")).toBe(false);
		expect(usesLocalVisionEndpoint("builtin-local:qwen2.5-vl-7b")).toBe(true);
		let called = false;
		const fetchImpl = (async () => {
			called = true;
			throw new Error("must not call local vision");
		}) as typeof fetch;
		const commands = await planWithLocalVision({
			screenshotDataUrl: image,
			elements,
			goal: "点发送",
			mode: "drive",
			locale: "zh",
			visionModel: "host-agent",
			fetchImpl,
		});
		expect(commands).toBeNull();
		expect(called).toBe(false);
	});
});

describe("planWithLocalVision", () => {
	it("sends screenshot plus element table and parses streamed command lines", async () => {
		const requests: Array<{ url: string; body: { model: string; messages: Array<{ role: string; content: unknown }> } }> = [];
		const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
			requests.push({ url: String(url), body: JSON.parse(String(init?.body)) });
			return sseResponse([
				'data: {"choices":[{"delta":{"content":"press #0\\n"}}]}\n',
				'data: {"choices":[{"delta":{"content":"say \\"已点击\\"\\n"}}]}\n',
				"data: [DONE]\n",
			]);
		}) as typeof fetch;

		const commands = await planWithLocalVision({
			screenshotDataUrl: image,
			elements,
			goal: "点发送",
			mode: "drive",
			locale: "zh",
			visionModel: "builtin-local:qwen2.5-vl-7b",
			fetchImpl,
		});
		expect(commands).toMatchObject([{ verb: "el_click", elementId: 0 }, { verb: "say", text: "已点击" }]);
		expect(requests[0]?.url).toBe("http://127.0.0.1:8086/v1/chat/completions");
		expect(requests[0]?.body.model).toBe("qwen2.5-vl-7b");
		const userMessage = requests[0]?.body.messages[1] as {
			content: Array<{ type: string; text?: string; image_url?: { url: string } }>;
		};
		expect(userMessage.content[0]?.text).toContain('#0 button "发送"');
		expect(userMessage.content[1]?.image_url?.url).toBe("data:image/jpeg;base64,AAAA");
	});

	it("dispatches each command line as soon as it arrives", async () => {
		const encoder = new TextEncoder();
		let secondLineSent = false;
		let firstLineSeenBeforeSecond = false;
		const received: string[] = [];
		const fetchImpl = (async () => {
			const body = new ReadableStream<Uint8Array>({
				async start(controller) {
					controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"press #0\\n"}}]}\n'));
					await new Promise((resolve) => setTimeout(resolve, 25));
					secondLineSent = true;
					controller.enqueue(
						encoder.encode('data: {"choices":[{"delta":{"content":"say \\"done\\"\\n"}}]}\n'),
					);
					controller.enqueue(encoder.encode("data: [DONE]\n"));
					controller.close();
				},
			});
			return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
		}) as typeof fetch;
		const commands = await planWithLocalVision({
			screenshotDataUrl: image,
			elements,
			goal: "点发送",
			mode: "drive",
			locale: "zh",
			visionModel: "builtin-local:qwen2.5-vl-7b",
			fetchImpl,
			onCommand: (command) => {
				if (command.verb === "el_click") firstLineSeenBeforeSecond = !secondLineSent;
				received.push(command.raw);
			},
		});
		expect(firstLineSeenBeforeSecond).toBe(true);
		expect(received).toEqual(["press #0", 'say "done"']);
		expect(commands).toHaveLength(2);
	});

	it("passes history and multi-round context for follow-up rounds", async () => {
		let payload: { messages: Array<{ role: string; content: unknown }> } | null = null;
		const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
			payload = JSON.parse(String(init?.body)) as typeof payload;
			return sseResponse(['data: {"choices":[{"delta":{"content":"press #0\\n"}}]}\n', "data: [DONE]\n"]);
		}) as typeof fetch;
		await planWithLocalVision({
			screenshotDataUrl: image,
			elements,
			goal: "点发送",
			mode: "drive",
			locale: "zh",
			visionModel: "builtin-local:qwen2.5-vl-7b",
			round: 2,
			previousSteps: ['点击「首页」'],
			history: [
				{ role: "user", text: "打开设置" },
				{ role: "assistant", text: "已打开设置。" },
			],
			fetchImpl,
		});
		const messages = payload?.messages ?? [];
		expect(messages).toHaveLength(4);
		expect(messages[1]).toMatchObject({ role: "user", content: "打开设置" });
		expect(messages[2]).toMatchObject({ role: "assistant", content: "已打开设置。" });
		const content = messages[3]?.content as Array<{ type: string; text?: string }>;
		expect(content[0]?.text).toContain("Round: 2");
		expect(content[0]?.text).toContain('点击「首页」');
	});

	it("returns null on transport failure, non-image screenshot or rejected actions in guide mode", async () => {
		const failing = (async () => new Response("no", { status: 500 })) as typeof fetch;
		await expect(
			planWithLocalVision({
				screenshotDataUrl: image,
				elements,
				goal: "点发送",
				mode: "drive",
				locale: "zh",
				visionModel: "local-ollama",
				fetchImpl: failing,
			}),
		).resolves.toBeNull();
		await expect(
			planWithLocalVision({
				screenshotDataUrl: "https://example.com/a.jpg",
				elements,
				goal: "点发送",
				mode: "drive",
				locale: "zh",
				visionModel: "local-ollama",
				fetchImpl: failing,
			}),
		).resolves.toBeNull();

		const mutating = (async () =>
			sseResponse(['data: {"choices":[{"delta":{"content":"press #0\\n"}}]}\n', "data: [DONE]\n"])) as typeof fetch;
		await expect(
			planWithLocalVision({
				screenshotDataUrl: image,
				elements,
				goal: "点发送",
				mode: "guide",
				locale: "zh",
				visionModel: "local-ollama",
				fetchImpl: mutating,
			}),
		).resolves.toBeNull();
	});
});
