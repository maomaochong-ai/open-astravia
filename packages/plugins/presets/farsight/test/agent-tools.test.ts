// @vitest-environment jsdom
import type {
	PluginAgentToolRegistration,
	PluginContext,
	PluginDesktopAction,
	PluginDesktopElement,
	PluginDesktopOverlayAnnotation,
} from "@astravia-org/plugin-sdk";
import { describe, expect, it, vi } from "vitest";
import { registerFarsightAgentTools } from "../src/agent-tools";

function setup(
	options: {
		elements?: PluginDesktopElement[];
		screenError?: string;
		ocrLines?: Array<{ text: string; x?: number; y?: number }>;
	} = {},
) {
	const elements = options.elements ?? [
		{ n: 0, role: "button", name: "发送", x: 100, y: 100, w: 80, h: 32 },
		{ n: 1, role: "button", name: "删除", x: 200, y: 100, w: 80, h: 32 },
	];
	const acts: PluginDesktopAction[] = [];
	const overlayCalls: Array<{ target: string; annotations: PluginDesktopOverlayAnnotation[]; answer?: string }> = [];
	const registered: PluginAgentToolRegistration[] = [];
	const ctx = {
		desktopControl: {
			async elementSnapshot() {
				return { target: "own-window", revision: 7, elements };
			},
			async screenSnapshot() {
				if (options.screenError) throw new Error(options.screenError);
				return { target: "own-window", revision: 7, dataUrl: "data:image/png;base64,AA==" };
			},
			async act(input: { action: PluginDesktopAction }) {
				acts.push(input.action);
				return { target: "own-window", revision: 8 };
			},
			async launchApp() {
				return { launched: true };
			},
			async closeApp() {
				return { closed: true };
			},
			async overlay(input: { target: string; annotations: PluginDesktopOverlayAnnotation[]; answer?: string }) {
				overlayCalls.push(input);
			},
			async permissionStatus() {
				return { supported: true, microphone: true, accessibility: true, screenRecording: true };
			},
			async permissionRequest() {
				return { granted: true };
			},
		},
		agent: {
			registerTool(registration: PluginAgentToolRegistration) {
				registered.push(registration);
				return { dispose: vi.fn() };
			},
		},
	} as unknown as PluginContext;
	const readScreenText = vi.fn(async () => options.ocrLines ?? [{ text: "发送按钮", x: 140, y: 116 }]);
	const speak = vi.fn();
	const setAnswer = vi.fn();
	const clearAnnotations = vi.fn();
	const pushEvent = vi.fn();
	localStorage.clear();
	const disposables = registerFarsightAgentTools(ctx, {
		readScreenText,
		speak,
		setAnswer,
		clearAnnotations,
		pushEvent,
	});
	const tool = (name: string) => {
		const found = registered.find((candidate) => candidate.name === name);
		if (!found) throw new Error(`tool not registered: ${name}`);
		return found;
	};
	const invoke = async (name: string, input: Record<string, unknown>) =>
		await tool(name).handler({
			trigger: { kind: "tool-call", input },
		} as never);
	return { registered, tool, invoke, acts, overlayCalls, readScreenText, speak, setAnswer, clearAnnotations, pushEvent, disposables };
}

describe("Farsight agent tools", () => {
	it("registers observe/act/guide tools with declared scopes", () => {
		const { registered, tool } = setup();
		expect(registered.map((item) => item.name)).toEqual([
			"farsight_observe",
			"farsight_act",
			"farsight_guide",
			"farsight_say",
			"farsight_answer",
			"farsight_done",
			"farsight_next",
			"farsight_clear",
		]);
		for (const item of registered) {
			expect(item.scope_use).toEqual(expect.arrayContaining(["conversation", "project", "cli"]));
		}
		expect(tool("farsight_observe").description).toContain("Observe");
	});

	it("writes one concise audit event per tool call with tool name, target and outcome", async () => {
		const harness = setup();
		await harness.invoke("farsight_observe", {});
		await harness.invoke("farsight_act", { action: "click", element: 0 });
		await harness.invoke("farsight_guide", { kind: "point", element: 0, label: "发送" });
		const longText = "很长的内容".repeat(120);
		await harness.invoke("farsight_say", { text: longText });
		await harness.invoke("farsight_answer", { text: longText });
		await harness.invoke("farsight_done", { text: "已完成" });
		await harness.invoke("farsight_next", { waitMs: 0 });
		await harness.invoke("farsight_clear", {});

		expect(harness.pushEvent).toHaveBeenCalledTimes(8);
		const events = harness.pushEvent.mock.calls.map(([text]) => String(text));
		expect(events[0]).toContain("farsight_observe");
		expect(events[0]).toContain("target=own-window");
		expect(events[0]).toContain("elements=2");
		expect(events[0]).toContain("ocr=1");
		expect(events[1]).toContain("farsight_act");
		expect(events[1]).toContain("target=own-window");
		expect(events[1]).toContain("click");
		expect(events[2]).toContain("farsight_guide");
		expect(events[2]).toContain("annotated");
		expect(events[3]).toContain("farsight_say");
		expect(events[3]).toContain("target=speech");
		expect(events[4]).toContain("farsight_answer");
		expect(events[5]).toContain("farsight_done");
		expect(events[5]).toContain("completed");
		expect(events[6]).toContain("farsight_next");
		expect(events[6]).toContain("next");
		expect(events[7]).toContain("farsight_clear");
		expect(events[7]).toContain("cleared");
		for (const event of events) {
			expect(event.length).toBeLessThanOrEqual(200);
			expect(event).not.toContain(longText);
		}
	});

	it("records a short error summary in the audit event when a tool fails", async () => {
		const harness = setup();
		const result = await harness.invoke("farsight_act", { action: "click", element: 99 });
		expect(result).toMatchObject({ ok: false });
		expect(harness.pushEvent).toHaveBeenCalledTimes(1);
		const event = String(harness.pushEvent.mock.calls[0]?.[0]);
		expect(event).toContain("farsight_act");
		expect(event).toContain("error:");
		expect(event).toContain("Element #99");
	});

	it("observes elements and OCR lines, and tolerates screenshot failures", async () => {
		const harness = setup();
		const observed = await harness.invoke("farsight_observe", {});
		expect(observed).toMatchObject({ ok: true, target: "own-window", revision: 7, elementTotal: 2 });
		expect((observed as { ocr?: unknown[] }).ocr).toHaveLength(1);
		expect(harness.readScreenText).toHaveBeenCalledOnce();

		const failing = setup({ screenError: "screen recording denied" });
		const fallback = await failing.invoke("farsight_observe", {});
		expect(fallback).toMatchObject({ ok: true, ocrError: "screen recording denied" });
	});

	it("truncates long OCR lines and keeps tool audit events free of screen text", async () => {
		const longLine = "很长的屏幕文字".repeat(60);
		const filler = Array.from({ length: 70 }, (_, index) => ({
			text: `line-${index}`,
			x: index,
			y: index,
		}));
		const harness = setup({ ocrLines: [{ text: longLine, x: 500, y: 500 }, ...filler] });
		const observed = await harness.invoke("farsight_observe", {});
		const ocr = (observed as { ocr?: Array<{ text: string; x?: number; y?: number }> }).ocr ?? [];
		expect(ocr).toHaveLength(60);
		expect(ocr[0]).toEqual({ text: longLine.slice(0, 160), x: 500, y: 500 });
		const event = String(harness.pushEvent.mock.calls[0]?.[0]);
		expect(event).toContain("ocr=60");
		expect(event).not.toContain("很长的屏幕文字");
		expect(event.length).toBeLessThanOrEqual(200);

		const next = await harness.invoke("farsight_next", { waitMs: 0 });
		expect((next as { ocr?: unknown[] }).ocr).toHaveLength(60);
		const nextEvent = String(harness.pushEvent.mock.calls[1]?.[0]);
		expect(nextEvent).toContain("farsight_next");
		expect(nextEvent).not.toContain("很长的屏幕文字");

		const blanks = setup({ ocrLines: [{ text: "   " }, { text: "有效文字", x: 10, y: 20 }] });
		const blankObserved = await blanks.invoke("farsight_observe", {});
		expect((blankObserved as { ocr?: unknown[] }).ocr).toEqual([{ text: "有效文字", x: 10, y: 20 }]);
	});

	it("executes grounded actions and blocks risky targets until confirmed", async () => {
		const harness = setup();
		const click = await harness.invoke("farsight_act", { action: "click", element: 0 });
		expect(click).toMatchObject({ ok: true, revision: 8 });
		expect(harness.acts).toEqual([{ type: "click", element: 0 }]);

		const risky = await harness.invoke("farsight_act", { action: "click", element: 1 });
		expect(risky).toMatchObject({ ok: false, needsConfirmation: true });
		expect(harness.acts).toHaveLength(1);

		const confirmed = await harness.invoke("farsight_act", {
			action: "click",
			element: 1,
			confirmed: true,
		});
		expect(confirmed).toMatchObject({ ok: true });
		expect(harness.acts).toEqual([
			{ type: "click", element: 0 },
			{ type: "click", element: 1 },
		]);

		const missing = await harness.invoke("farsight_act", { action: "type", element: 99, text: "hello" });
		expect(missing).toMatchObject({ ok: false });
		expect(harness.acts).toHaveLength(2);
		const typed = await harness.invoke("farsight_act", { action: "type", element: 0, text: "hello" });
		expect(typed).toMatchObject({ ok: true });
		expect(harness.acts.at(-1)).toEqual({ type: "type", element: 0, text: "hello" });

		const launch = await harness.invoke("farsight_act", { action: "launch_app", text: "Calculator" });
		expect(launch).toMatchObject({ ok: true, launched: true });
	});

	it("keeps negative scroll deltas signed instead of clamping them to zero", async () => {
		const harness = setup();
		const result = await harness.invoke("farsight_act", {
			action: "scroll",
			point: { x: 500, y: 500 },
			dx: -120,
			dy: -600,
		});
		expect(result).toMatchObject({ ok: true });
		expect(harness.acts).toEqual([{ type: "scroll", point: { x: 500, y: 500 }, dx: -120, dy: -600 }]);
	});

	it("guides the user without clicking and can clear the overlay", async () => {
		const harness = setup();
		const result = await harness.invoke("farsight_guide", {
			kind: "step",
			element: 0,
			step: 2,
			label: "点这里",
			answer: "先点击发送",
		});
		expect(result).toMatchObject({ ok: true });
		expect(harness.acts).toHaveLength(0);
		expect(harness.overlayCalls[0]).toMatchObject({
			target: "own-window",
			annotations: [expect.objectContaining({ kind: "step", step: 2, label: "点这里" })],
			answer: "先点击发送",
		});

		const cleared = await harness.invoke("farsight_guide", { clear: true });
		expect(cleared).toEqual({ ok: true, cleared: true });
		expect(harness.overlayCalls.at(-1)?.annotations).toEqual([]);
	});

	it("maps say/answer/done/next/clear to host tools with preference-aware speech", async () => {
		localStorage.setItem("astravia.farsight.tts", "1");
		const harness = setup();
		const spoken = await harness.invoke("farsight_say", { text: "正在处理" });
		expect(spoken).toMatchObject({ ok: true, spoken: true });
		expect(harness.speak).toHaveBeenCalledWith("正在处理");

		localStorage.setItem("astravia.farsight.tts", "0");
		const muted = await harness.invoke("farsight_say", { text: "静音时" });
		expect(muted).toMatchObject({ ok: true, spoken: false });
		expect(harness.speak).toHaveBeenCalledTimes(1);

		await harness.invoke("farsight_answer", { text: "先点发送" });
		expect(harness.setAnswer).toHaveBeenCalledWith("先点发送");

		const done = await harness.invoke("farsight_done", { text: "已完成" });
		expect(done).toMatchObject({ ok: true, completed: true });

		const next = await harness.invoke("farsight_next", { waitMs: 0 });
		expect(next).toMatchObject({ ok: true, next: true, elementTotal: 2 });

		await harness.invoke("farsight_clear", {});
		expect(harness.clearAnnotations).toHaveBeenCalled();
		expect(harness.overlayCalls.at(-1)?.annotations).toEqual([]);
	});

	it("enforces guide/dry-run/screen-control preferences in farsight_act", async () => {
		const guide = setup();
		localStorage.setItem("astravia.farsight.mode", "guide");
		const blocked = await guide.invoke("farsight_act", { action: "click", element: 0 });
		expect(blocked).toMatchObject({ ok: false });
		expect(guide.acts).toHaveLength(0);

		const dry = setup();
		localStorage.setItem("astravia.farsight.mode", "dry-run");
		const preview = await dry.invoke("farsight_act", { action: "click", element: 0 });
		expect(preview).toMatchObject({ ok: false, needsConfirmation: true });
		expect(dry.acts).toHaveLength(0);
		const confirmed = await dry.invoke("farsight_act", { action: "click", element: 0, confirmed: true });
		expect(confirmed).toMatchObject({ ok: true });

		const off = setup();
		localStorage.setItem("astravia.farsight.mode", "drive");
		localStorage.setItem("astravia.farsight.screen-control", "0");
		expect(await off.invoke("farsight_act", { action: "click", element: 0 })).toMatchObject({ ok: false });
	});
});
