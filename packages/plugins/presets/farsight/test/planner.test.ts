import type { PluginAiApi, PluginAiCompleteRequest } from "@astravia-org/plugin-sdk";
import { describe, expect, it, vi } from "vitest";
import { planWithAgent } from "../src/planner";

const elements = [{ n: 0, role: "button", name: "发送", x: 100, y: 100, w: 80, h: 32 }];

describe("planWithAgent vision input", () => {
	it("attaches the screenshot when provided and parses commands", async () => {
		const complete = vi.fn(async (_request: PluginAiCompleteRequest) => ({ text: "press #0" }));
		const ai = { complete } as unknown as PluginAiApi;
		const commands = await planWithAgent(ai, {
			goal: "点发送",
			mode: "drive",
			elements,
			locale: "zh",
			screenshotDataUrl: "data:image/jpeg;base64,AAAA",
		});
		expect(commands).toMatchObject([{ verb: "el_click", elementId: 0 }]);
		expect(complete).toHaveBeenCalledTimes(1);
		expect(complete.mock.calls[0]?.[0].images).toEqual(["data:image/jpeg;base64,AAAA"]);
	});

	it("falls back to the element table when the selected model rejects images", async () => {
		const complete = vi
			.fn()
			.mockRejectedValueOnce(new Error("model does not support images"))
			.mockResolvedValueOnce({ text: "press #0" });
		const ai = { complete } as unknown as PluginAiApi;
		const commands = await planWithAgent(ai, {
			goal: "点发送",
			mode: "drive",
			elements,
			locale: "zh",
			screenshotDataUrl: "data:image/jpeg;base64,AAAA",
		});
		expect(commands).toMatchObject([{ verb: "el_click", elementId: 0 }]);
		expect(complete).toHaveBeenCalledTimes(2);
		expect(complete.mock.calls[1]?.[0].images).toBeUndefined();
	});
});
