import { describe, expect, it } from "vitest";
import { pickPointerTarget, resolvePointerWithDexter } from "../src/dexter-client";

const image = "data:image/jpeg;base64,AAAA";

describe("pickPointerTarget", () => {
	it("uses the prediction when it is close to the planner hint", () => {
		expect(pickPointerTarget({ normX: 0.3, normY: 0.4, ms: 90 }, { x: 300, y: 410 })).toEqual({
			x: 300,
			y: 400,
			ms: 90,
		});
	});

	it("keeps the hint when the prediction drifts too far, and falls back when unavailable", () => {
		expect(pickPointerTarget({ normX: 0.9, normY: 0.9 }, { x: 100, y: 100 })).toEqual({ x: 100, y: 100 });
		expect(pickPointerTarget(null, { x: 120, y: 340 })).toEqual({ x: 120, y: 340 });
		expect(pickPointerTarget(null)).toBeNull();
	});
});

describe("resolvePointerWithDexter", () => {
	it("posts the screenshot and task to the local Dexter service", async () => {
		const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
		const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
			requests.push({ url: String(url), body: JSON.parse(String(init?.body)) });
			return new Response(JSON.stringify({ normX: 0.25, normY: 0.75, ms: 42 }), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		}) as typeof fetch;
		const result = await resolvePointerWithDexter({
			screenshotDataUrl: image,
			task: "blue send button",
			hint: { x: 250, y: 750 },
			fetchImpl,
		});
		expect(result).toEqual({ x: 250, y: 750, ms: 42 });
		expect(requests[0]?.url).toBe("http://127.0.0.1:8084/predict");
		expect(requests[0]?.body).toMatchObject({ jpegBase64: "AAAA", task: "blue send button" });
	});

	it("returns the hint when the service fails or the screenshot is not a data URL", async () => {
		const failing = (async () => new Response("nope", { status: 503 })) as typeof fetch;
		await expect(
			resolvePointerWithDexter({ screenshotDataUrl: image, task: "x", hint: { x: 10, y: 20 }, fetchImpl: failing }),
		).resolves.toEqual({ x: 10, y: 20 });
		await expect(
			resolvePointerWithDexter({ screenshotDataUrl: "https://example.com/a.jpg", task: "x", fetchImpl: failing }),
		).resolves.toBeNull();
	});
});
