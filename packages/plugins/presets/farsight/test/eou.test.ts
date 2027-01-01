import { describe, expect, it, vi } from "vitest";
import {
	decideTurnComplete,
	isLocallyIncomplete,
	mergeTranscript,
	probeLiveKitEou,
	setLiveKitEouBaseUrl,
	setLiveKitEouNetwork,
} from "../src/eou";

describe("local EOU heuristic", () => {
	it("treats trailing conjunctions, particles and punctuation as incomplete", () => {
		expect(isLocallyIncomplete("")).toBe(true);
		expect(isLocallyIncomplete("帮我把")).toBe(true);
		expect(isLocallyIncomplete("打开设置，")).toBe(true);
		expect(isLocallyIncomplete("先点发送然后")).toBe(true);
		expect(isLocallyIncomplete("打开设置")).toBe(false);
		expect(isLocallyIncomplete("click send")).toBe(false);
	});

	it("uses the local LiveKit EOU service when available and falls back to the heuristic otherwise", async () => {
		const calls: Array<{ url: string; body: string }> = [];
		const okFetch = (async (url: string | URL | Request, init?: RequestInit) => {
			calls.push({ url: String(url), body: String(init?.body) });
			return new Response(JSON.stringify({ probability: 0.61, threshold: 0.5, complete: true, ms: 6 }), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		}) as typeof fetch;
		expect(await probeLiveKitEou("打开设置", [], okFetch)).toEqual({
			probability: 0.61,
			threshold: 0.5,
			complete: true,
			ms: 6,
		});
		expect(calls[0]).toMatchObject({ url: "http://127.0.0.1:8085/eou" });
		expect(JSON.parse(calls[0]?.body ?? "{}")).toMatchObject({ text: "打开设置", lang: "zh" });
		expect(await decideTurnComplete("打开设置", [], okFetch)).toBe(true);

		const downFetch = (async () => {
			throw new Error("offline");
		}) as typeof fetch;
		expect(await probeLiveKitEou("打开设置", [], downFetch)).toBeNull();
		expect(await decideTurnComplete("先点发送然后", [], downFetch)).toBe(false);
		expect(await decideTurnComplete("打开设置", [], downFetch)).toBe(true);
	});

	it("uses the managed service loopback address when one is registered", async () => {
		const urls: string[] = [];
		const fetchImpl = (async (url: string | URL | Request) => {
			urls.push(String(url));
			return new Response(JSON.stringify({ probability: 0.2, threshold: 0.01, complete: true, ms: 4 }), {
				status: 200,
			});
		}) as typeof fetch;
		setLiveKitEouBaseUrl("http://127.0.0.1:45678/");
		await probeLiveKitEou("打开设置", [], fetchImpl);
		expect(urls[0]).toBe("http://127.0.0.1:45678/eou");
		setLiveKitEouBaseUrl(null);
		await probeLiveKitEou("打开设置", [], fetchImpl);
		expect(urls[1]).toBe("http://127.0.0.1:8085/eou");
	});

	it("routes EOU through the host network proxy to avoid renderer CORS", async () => {
		const request = vi.fn(async () => ({
			ok: true,
			status: 200,
			statusText: "OK",
			headers: {},
			body: { probability: 0.71, threshold: 0.5, complete: true, ms: 5 },
		}));
		setLiveKitEouBaseUrl("http://127.0.0.1:45678/");
		setLiveKitEouNetwork({ request } as unknown as never);
		try {
			const result = await probeLiveKitEou("打开设置", [], (async () => {
				throw new Error("direct fetch should not run");
			}) as typeof fetch);
			expect(result).toMatchObject({ complete: true, probability: 0.71 });
			expect(request).toHaveBeenCalledWith(
				expect.objectContaining({
					url: "http://127.0.0.1:45678/eou",
					method: "POST",
					responseType: "json",
					body: expect.objectContaining({ type: "json" }),
				}),
			);
		} finally {
			setLiveKitEouNetwork(null);
			setLiveKitEouBaseUrl(null);
		}
	});

	it("merges transcript fragments by script", () => {
		expect(mergeTranscript("打开设置", "然后点关于")).toBe("打开设置然后点关于");
		expect(mergeTranscript("open", "settings")).toBe("open settings");
		expect(mergeTranscript("", "打开设置")).toBe("打开设置");
		expect(mergeTranscript("打开设置", "")).toBe("打开设置");
	});
});
