import { describe, expect, it } from "vitest";
import { planWithLocalVision, resolveVisionEndpoint } from "../src/vision-planner";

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
