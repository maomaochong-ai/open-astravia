import type { PluginAiApi, PluginAiCompleteRequest } from "@astravia-org/plugin-sdk";
import { describe, expect, it, vi } from "vitest";
import { buildPlannerSystemPrompt } from "../src/commands";
import { planWithAgent } from "../src/planner";

const elements = [{ n: 0, role: "button", name: "发送", x: 100, y: 100, w: 80, h: 32 }];

describe("planWithAgent vision input", () => {
	it("attaches the screenshot when provided and parses structured actions", async () => {
		const complete = vi.fn(async (_request: PluginAiCompleteRequest) => ({
			text: '[{"verb":"click","element":0}]',
		}));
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

	it("uses the element-table-only system prompt when no screenshot is attached", async () => {
		const complete = vi.fn(async (_request: PluginAiCompleteRequest) => ({
			text: '[{"verb":"click","element":0}]',
		}));
		const ai = { complete } as unknown as PluginAiApi;
		await planWithAgent(ai, { goal: "点发送", mode: "drive", elements, locale: "zh" });
		const request = complete.mock.calls[0]?.[0];
		expect(request?.images).toBeUndefined();
		expect(request?.systemPrompt).toContain("No screenshot is attached");
	});

	it("includes the browser snapshot and parses browser actions", async () => {
		const complete = vi.fn(async (_request: PluginAiCompleteRequest) => ({
			text: '[{"verb":"browser_click","target":"@e7"}]',
		}));
		const ai = { complete } as unknown as PluginAiApi;
		const commands = await planWithAgent(ai, {
			goal: "点击登录",
			mode: "drive",
			elements,
			locale: "zh",
			screenshotDataUrl: "data:image/jpeg;base64,AAAA",
			browser: {
				url: "https://example.com/login",
				title: "Login",
				snapshot: 'button "登录" [ref=@e7]',
			},
		});
		expect(commands).toMatchObject([{ verb: "browser_click", target: "@e7" }]);
		const request = complete.mock.calls[0]?.[0];
		expect(request?.systemPrompt).toContain('"verb":"browser_click"');
		expect(request?.prompt).toContain("https://example.com/login");
		expect(request?.prompt).toContain('button "登录" [ref=@e7]');
	});

	it("instructs the planner with generic desktop-control rules instead of app-specific examples", async () => {
		const complete = vi.fn(async (_request: PluginAiCompleteRequest) => ({
			text: '[{"verb":"click","element":0}]',
		}));
		const ai = { complete } as unknown as PluginAiApi;
		await planWithAgent(ai, {
			goal: "打开示例应用并完成登录",
			mode: "drive",
			elements,
			locale: "en",
			screenshotDataUrl: "data:image/jpeg;base64,AAAA",
		});
		const systemPrompt = complete.mock.calls[0]?.[0].systemPrompt ?? "";
		expect(systemPrompt).toContain("do not stop right after launching");
		expect(systemPrompt).toContain("login/sign-in/register");
		expect(systemPrompt).toContain("observe -> act -> verify loop");
		expect(systemPrompt).toContain("Output structure is decided by the model");
		expect(systemPrompt).not.toContain("for example QQ");
	});

	it("includes OCR screen text with coordinates so a text-only model can locate visible buttons", async () => {
		const complete = vi.fn(async (_request: PluginAiCompleteRequest) => ({
			text: '[{"verb":"click","x":500,"y":550}]',
		}));
		const ai = { complete } as unknown as PluginAiApi;
		const commands = await planWithAgent(ai, {
			goal: "打开应用并登录",
			mode: "drive",
			elements: [],
			locale: "zh",
			screenText: [
				{ text: "选择账号登录", x: 400, y: 150, w: 400, h: 100 },
				{ text: "登录", x: 500, y: 550, w: 400, h: 100 },
			],
		});
		expect(commands).toMatchObject([{ verb: "click", x: 500, y: 550 }]);
		const prompt = complete.mock.calls[0]?.[0].prompt ?? "";
		expect(prompt).toContain("Visible screen text");
		expect(prompt).toContain('"登录" @500,550');
	});

	it("falls back to the element table when the selected model rejects images", async () => {
		const complete = vi
			.fn()
			.mockRejectedValueOnce(new Error("model does not support images"))
			.mockResolvedValueOnce({ text: '[{"verb":"click","element":0}]' });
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
		expect(complete.mock.calls[1]?.[0].systemPrompt).toContain("No screenshot is attached");
	});

	it("retries a prose reply after image fallback with a pure-text element-table request", async () => {
		const complete = vi
			.fn()
			.mockRejectedValueOnce(new Error("model does not support images"))
			.mockResolvedValueOnce({ text: "抱歉，我不太明白你的意思。" })
			.mockResolvedValueOnce({ text: '[{"verb":"click","element":0}]' });
		const ai = { complete } as unknown as PluginAiApi;
		const commands = await planWithAgent(ai, {
			goal: "点发送",
			mode: "drive",
			elements,
			locale: "zh",
			screenshotDataUrl: "data:image/jpeg;base64,AAAA",
		});
		expect(commands).toMatchObject([{ verb: "el_click", elementId: 0 }]);
		expect(complete).toHaveBeenCalledTimes(3);
		expect(complete.mock.calls[1]?.[0].images).toBeUndefined();
		expect(complete.mock.calls[2]?.[0].images).toBeUndefined();
		expect(complete.mock.calls[2]?.[0].systemPrompt).toContain("No screenshot is attached");
		expect(complete.mock.calls[2]?.[0].prompt).toContain("JSON array of action objects only");
	});

	it("advertises builtin_* actions when the built-in browser context is attached", () => {
		const prompt = buildPlannerSystemPrompt("drive", "zh", { hasScreenshot: false, builtinBrowser: true });
		expect(prompt).toContain("builtin_open");
		expect(prompt).toContain("builtin_click");
		expect(prompt).not.toContain("browser_click");
	});

	it("retries once when the model emits prose or legacy command lines instead of JSON", async () => {
		const complete = vi
			.fn()
			.mockResolvedValueOnce({ text: "抱歉，我不太明白你的意思。" })
			.mockResolvedValueOnce({
				text: '[{"verb":"click","x":130,"y":225},{"verb":"done","text":"已点击"}]',
			});
		const ai = { complete } as unknown as PluginAiApi;
		const commands = await planWithAgent(ai, {
			goal: "点击登录",
			mode: "drive",
			elements,
			locale: "zh",
		});
		expect(complete).toHaveBeenCalledTimes(2);
		expect(commands).toMatchObject([{ verb: "click", x: 130, y: 225 }, { verb: "done" }]);
		expect(complete.mock.calls[1]?.[0].prompt).toContain("JSON array of action objects only");
	});

	it("does not execute the retired plain-text command-line DSL", async () => {
		const complete = vi.fn(async () => ({ text: 'click 130 225\ndone "已点击"' }));
		const ai = { complete } as unknown as PluginAiApi;
		const commands = await planWithAgent(ai, {
			goal: "点击登录",
			mode: "drive",
			elements,
			locale: "zh",
		});
		expect(complete).toHaveBeenCalledTimes(2);
		expect(commands).toBeNull();
	});

	it("includes inherited continuation context after a summary", async () => {
		const complete = vi.fn(async (_request: PluginAiCompleteRequest) => ({ text: '[{"verb":"next"}]' }));
		const ai = { complete } as unknown as PluginAiApi;
		await planWithAgent(ai, {
			goal: "再查看第二个群聊并补充总结",
			mode: "drive",
			elements,
			locale: "zh",
			continuation: {
				previousGoal: "打开桌面聊天应用查看活跃群聊",
				previousReply: "已总结第一个群聊",
				previousObservations: ["screen: 群聊 A 消息"],
			},
		});
		const prompt = complete.mock.calls[0]?.[0].prompt ?? "";
		expect(prompt).toContain("Continuation context");
		expect(prompt).toContain("Earlier goal: 打开桌面聊天应用查看活跃群聊");
		expect(prompt).toContain("Earlier answer: 已总结第一个群聊");
		expect(prompt).toContain("群聊 A 消息");
	});

	it("omits the earlier-observations section when there are no observations", async () => {
		const complete = vi.fn(async (_request: PluginAiCompleteRequest) => ({ text: '[{"verb":"next"}]' }));
		const ai = { complete } as unknown as PluginAiApi;
		await planWithAgent(ai, {
			goal: "点发送",
			mode: "drive",
			elements,
			locale: "zh",
		});
		const prompt = complete.mock.calls[0]?.[0].prompt ?? "";
		expect(prompt).not.toContain("Earlier observations collected during this run");
	});

	it("keeps OCR screen text in the pure-text fallback prompt after an image rejection", async () => {
		const complete = vi
			.fn()
			.mockRejectedValueOnce(new Error("model does not support images"))
			.mockResolvedValueOnce({ text: '[{"verb":"click","x":500,"y":550}]' });
		const ai = { complete } as unknown as PluginAiApi;
		const commands = await planWithAgent(ai, {
			goal: "登录",
			mode: "drive",
			elements: [],
			locale: "zh",
			screenshotDataUrl: "data:image/jpeg;base64,AAAA",
			screenText: [{ text: "登录", x: 500, y: 550, w: 400, h: 100 }],
		});
		expect(commands).toMatchObject([{ verb: "click", x: 500, y: 550 }]);
		expect(complete).toHaveBeenCalledTimes(2);
		const fallback = complete.mock.calls[1]?.[0];
		expect(fallback?.images).toBeUndefined();
		expect(fallback?.systemPrompt).toContain("No screenshot is attached");
		expect(fallback?.prompt).toContain("Visible screen text");
		expect(fallback?.prompt).toContain('"登录" @500,550');
	});

	it("includes OCR screen text together with the browser snapshot", async () => {
		const complete = vi.fn(async (_request: PluginAiCompleteRequest) => ({
			text: '[{"verb":"browser_click","target":"@e7"}]',
		}));
		const ai = { complete } as unknown as PluginAiApi;
		await planWithAgent(ai, {
			goal: "点击登录",
			mode: "drive",
			elements,
			locale: "zh",
			screenText: [{ text: "登录", x: 500, y: 550, w: 400, h: 100 }],
			browser: {
				url: "https://example.com/login",
				title: "Login",
				snapshot: 'button "登录" [ref=@e7]',
			},
		});
		const request = complete.mock.calls[0]?.[0];
		expect(request?.prompt).toContain("https://example.com/login");
		expect(request?.prompt).toContain('button "登录" [ref=@e7]');
		expect(request?.prompt).toContain("Visible screen text");
		expect(request?.prompt).toContain('"登录" @500,550');
	});

	it("aborts a stalled request after the timeout and cleans up its abort listener", async () => {
		vi.useFakeTimers();
		try {
			const controller = new AbortController();
			const removeSpy = vi.spyOn(controller.signal, "removeEventListener");
			let streamSignal: AbortSignal | undefined;
			let aborted = false;
			const stream = vi.fn((_request: PluginAiCompleteRequest, options?: { signal?: AbortSignal }) => {
				streamSignal = options?.signal;
				return new Promise<never>((_resolve, reject) => {
					options?.signal?.addEventListener("abort", () => {
						aborted = true;
						reject(new Error("request aborted"));
					});
				});
			});
			const ai = { stream } as unknown as PluginAiApi;
			const pending = planWithAgent(ai, {
				goal: "点发送",
				mode: "drive",
				elements,
				locale: "zh",
				signal: controller.signal,
			});
			await vi.advanceTimersByTimeAsync(20_000);
			await expect(pending).resolves.toBeNull();
			expect(aborted).toBe(true);
			expect(streamSignal?.aborted).toBe(true);
			expect(removeSpy).toHaveBeenCalledWith("abort", expect.any(Function));
		} finally {
			vi.useRealTimers();
		}
	});

	it("does not retry with the text fallback when the caller aborts an image request", async () => {
		const controller = new AbortController();
		const stream = vi.fn((_request: PluginAiCompleteRequest, options?: { signal?: AbortSignal }) => {
			return new Promise<never>((_resolve, reject) => {
				options?.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
			});
		});
		const ai = { stream } as unknown as PluginAiApi;
		const pending = planWithAgent(ai, {
			goal: "点发送",
			mode: "drive",
			elements,
			locale: "zh",
			screenshotDataUrl: "data:image/jpeg;base64,AAAA",
			signal: controller.signal,
		});
		controller.abort();
		await expect(pending).resolves.toBeNull();
		expect(stream).toHaveBeenCalledTimes(1);
	});

	it("removes the abort listener after a successful request", async () => {
		const controller = new AbortController();
		const removeSpy = vi.spyOn(controller.signal, "removeEventListener");
		const complete = vi.fn(async (_request: PluginAiCompleteRequest) => ({
			text: '[{"verb":"click","element":0}]',
		}));
		const ai = { complete } as unknown as PluginAiApi;
		await planWithAgent(ai, {
			goal: "点发送",
			mode: "drive",
			elements,
			locale: "zh",
			signal: controller.signal,
		});
		expect(removeSpy).toHaveBeenCalledWith("abort", expect.any(Function));
	});
});
