import type { PluginAiApi, PluginAiCompleteRequest } from "@astravia-org/plugin-sdk";
import { describe, expect, it, vi } from "vitest";
import { buildPlannerSystemPrompt } from "../src/commands";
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

	it("uses the element-table-only system prompt when no screenshot is attached", async () => {
		const complete = vi.fn(async (_request: PluginAiCompleteRequest) => ({ text: "press #0" }));
		const ai = { complete } as unknown as PluginAiApi;
		await planWithAgent(ai, { goal: "点发送", mode: "drive", elements, locale: "zh" });
		const request = complete.mock.calls[0]?.[0];
		expect(request?.images).toBeUndefined();
		expect(request?.systemPrompt).toContain("No screenshot is attached");
	});

	it("includes the browser snapshot and parses browser actions", async () => {
		const complete = vi.fn(async (_request: PluginAiCompleteRequest) => ({
			text: 'browser_click "@e7"',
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
		expect(request?.systemPrompt).toContain('browser_click "@eN"');
		expect(request?.prompt).toContain("https://example.com/login");
		expect(request?.prompt).toContain("button \"登录\" [ref=@e7]");
	});

	it("instructs the planner with generic desktop-control rules instead of app-specific examples", async () => {
		const complete = vi.fn(async (_request: PluginAiCompleteRequest) => ({ text: "press #0" }));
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
		const complete = vi.fn(async (_request: PluginAiCompleteRequest) => ({ text: "click 500 550" }));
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
		expect(complete.mock.calls[1]?.[0].systemPrompt).toContain("No screenshot is attached");
	});
	it("advertises builtin_* commands when the built-in browser context is attached", () => {
		const prompt = buildPlannerSystemPrompt("drive", "zh", { hasScreenshot: false, builtinBrowser: true });
		expect(prompt).toContain("builtin_open");
		expect(prompt).toContain("builtin_click");
		expect(prompt).not.toContain("browser_click");
	});

	it("retries once when the model emits tool-call markup instead of command lines", async () => {
		const complete = vi
			.fn()
			.mockResolvedValueOnce({ text: "抱歉，我不太明白你的意思。" })
			.mockResolvedValueOnce({ text: "click 130 225\ndone \"已点击\"" });
		const ai = { complete } as unknown as PluginAiApi;
		const commands = await planWithAgent(ai, {
			goal: "点击登录",
			mode: "drive",
			elements,
			locale: "zh",
		});
		expect(complete).toHaveBeenCalledTimes(2);
		expect(commands).toMatchObject([{ verb: "click", x: 130, y: 225 }, { verb: "done" }]);
		expect(complete.mock.calls[1]?.[0].prompt).toContain("Do not use XML, JSON, DSML");
	});

	it("recovers commands from DSML tool-call markup emitted by a provider", async () => {
		const complete = vi.fn(async () => ({
			text: '<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name="click">\n<｜｜DSML｜｜ parameter name="x" string="false">130</｜｜DSML｜｜ parameter>\n<｜｜DSML｜｜ parameter name="y" string="false">225</｜｜DSML｜｜ parameter>\n</｜｜DSML｜｜ invoke>\n<｜｜DSML｜｜ invoke name="press">\n<｜｜DSML｜｜ parameter name="key" string="true">Enter</｜｜DSML｜｜ parameter>\n</｜｜DSML｜｜ invoke>\n</｜｜DSML｜｜ calls>',
		}));
		const ai = { complete } as unknown as PluginAiApi;
		const commands = await planWithAgent(ai, {
			goal: "点登录",
			mode: "drive",
			elements,
			locale: "zh",
		});
		expect(commands).toMatchObject([
			{ verb: "click", x: 130, y: 225 },
			{ verb: "key", combo: "enter" },
		]);
	});

	it("includes inherited continuation context after a summary", async () => {
		const complete = vi.fn(async (_request: PluginAiCompleteRequest) => ({ text: "next" }));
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

});
