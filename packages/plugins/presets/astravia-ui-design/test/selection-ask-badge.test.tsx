/**
 * 追问徽标的接线：提交到底做了什么。
 *
 * 纯几何与锚点构造在 selection-ask.test.ts 里；这里盯住跨了边界的部分——提交只落
 * 备注、不自己发消息（派活统一交给 useNotesAutoDispatch），以及按钮文案不会在用户
 * 打字期间被 streaming 掀翻。
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

const sendPrompt = vi.fn(() => new Promise<void>(() => {}));
const setPromptAttachment = vi.fn();

vi.mock("../src/plugin-context", () => ({
	getPluginCtx: () => ({
		ui: { setPromptAttachment },
		conversation: { sendPrompt },
	}),
	notify: vi.fn(),
}));

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { PluginFsApi } from "@astravia-org/plugin-sdk";
import type { CanvasSelection } from "../src/canvas/DesignCanvas";
import { SelectionAskBadge } from "../src/canvas/SelectionAskBadge";
import { NotesStore } from "../src/notes/notes-store";
import type { AstraviaDesignFrameEntry } from "../src/astravia-design/manifest-types";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const frames: AstraviaDesignFrameEntry[] = [
	{ id: "login", title: "登录页", file: "frames/login.tsx", x: 100, y: 200, width: 390, height: 844 },
] as AstraviaDesignFrameEntry[];

const selection: CanvasSelection = {
	kind: "dom",
	frameId: "login",
	payload: {
		tag: "button",
		domPath: "body>div>button",
		classes: "rounded",
		text: "登录",
		rect: { x: 20, y: 60, width: 100, height: 40 },
		source: "frames/login.tsx:42",
	},
};

const storeFs = {
	readFile: () => Promise.reject(new Error("ENOENT")),
	writeFile: () => Promise.resolve(),
} as unknown as PluginFsApi;

let host: HTMLDivElement;
let root: Root;
let store: NotesStore;
let submitted = 0;

beforeEach(async () => {
	vi.clearAllMocks();
	submitted = 0;
	host = document.createElement("div");
	document.body.appendChild(host);
	root = createRoot(host);
	store = new NotesStore(storeFs, "/d/design.astd.d");
	await store.load();
});

afterEach(() => {
	act(() => root.unmount());
	host.remove();
	document.body.innerHTML = "";
});

function render({
	blockedReason = null,
	open = true,
	target = selection,
	slot = null,
}: { blockedReason?: string | null; open?: boolean; target?: CanvasSelection; slot?: HTMLElement | null } = {}): void {
	act(() => {
		root.render(
			<SelectionAskBadge
				notes={store}
				selection={target}
				frames={frames}
				visible
				blockedReason={blockedReason}
				open={open}
				onOpenChange={() => {}}
				onSubmitted={() => {
					submitted += 1;
				}}
				frameMenuSlot={slot}
			/>,
		);
	});
}

/** 在 popover 的输入框里打字并提交。 */
function type(text: string): void {
	const textarea = host.querySelector("textarea");
	if (!textarea) throw new Error("popover textarea not found");
	const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
	act(() => {
		setter?.call(textarea, text);
		textarea.dispatchEvent(new Event("input", { bubbles: true }));
	});
	act(() => {
		host.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
	});
}

it("提交只落一条备注，自己不发消息也不挂附件", () => {
	render();
	type("把这个按钮改成圆角");

	// 派活统一交给 useNotesAutoDispatch，这里发消息就会与它重复。
	expect(sendPrompt).not.toHaveBeenCalled();
	expect(setPromptAttachment).not.toHaveBeenCalled();
	expect(submitted).toBe(1);

	expect(store.notes).toHaveLength(1);
	expect(store.notes[0].messages[0]).toMatchObject({ author: "user", text: "把这个按钮改成圆角" });
	// 锚在选框右上角，也就是徽标刚才所在的位置。
	expect(store.notes[0].anchor).toMatchObject({
		kind: "element",
		frameId: "login",
		fx: 120,
		fy: 60,
		element: { tag: "button", source: "frames/login.tsx:42" },
	});
});

it("提交后不抢派活器的活：新备注仍是未交付状态", () => {
	render();
	type("交给派活器");

	// 徽标若自己 markDispatched，自动派活器就再也不会把它交出去了。
	expect(store.isDispatched(store.notes[0])).toBe(false);
});

it("agent 忙的时候提交，落的还是同一种备注", () => {
	render({ blockedReason: "Astravia 正在忙" });
	type("等它闲下来再说");

	expect(sendPrompt).not.toHaveBeenCalled();
	expect(store.notes).toHaveLength(1);
	expect(store.notes[0].anchor.kind).toBe("element");
});

it("按钮文案在打开那一刻定下，agent 中途收工也不改口", () => {
	render({ blockedReason: "Astravia 正在忙" });
	expect(host.textContent).toContain("canvas.ask.badge.note");

	// agent 收工了，但 popover 已经开着，用户正照着「添加备注」在写。
	render({ blockedReason: null });
	expect(host.textContent).toContain("canvas.ask.note.submit");
});

it("选中整个 frame 时不画徽标，popover 挂进 Frame Menu 的挂载点", () => {
	const slot = document.createElement("div");
	document.body.appendChild(slot);
	render({ target: { kind: "frames", ids: ["login"] }, slot });
	// 入口在 Frame Menu 里（画布负责放），这里不再在 frame 右上角另画一枚。
	expect(host.querySelector("button")).toBeNull();
	expect(host.querySelector("textarea")).toBeNull();
	expect(slot.querySelector("textarea")).not.toBeNull();
	expect(slot.textContent).toContain("登录页");
});

/** 浮层外壳入场动画的关键帧原文：按它身上的 class 到样式表里找。 */
function entryKeyframes(panel: Element): string {
	const css = readFileSync(resolve(process.cwd(), "src/style.css"), "utf8");
	const names = [...panel.classList].flatMap((name) => {
		const rule = new RegExp(`\\.${name} \\{\\s*animation: ([\\w-]+)`).exec(css);
		return rule ? [rule[1]] : [];
	});
	if (names.length !== 1) throw new Error(`expected one entry animation, found ${names.length}`);
	const start = css.indexOf(`@keyframes ${names[0]} {`);
	return css.slice(start, css.indexOf("\n}\n", start));
}

/**
 * Frame Menu 整个已经按 --astravia-design-lscale 反向缩放过。挂在里面的浮层入场时再乘一遍，那 180ms 里它
 * 就被多放大一次：画布缩到 30% 时先是三倍多宽（实测 886px），再跳回 274px。
 */
it("挂进 Frame Menu 的 popover 入场时不再乘一遍画布的反向缩放", () => {
	const slot = document.createElement("div");
	document.body.appendChild(slot);
	render({ target: { kind: "frames", ids: ["login"] }, slot });
	const inMenu = slot.querySelector(".astravia-design-note-surface");
	if (!inMenu) throw new Error("popover not rendered");
	expect(entryKeyframes(inMenu)).not.toContain("--astravia-design-lscale");
	slot.remove();

	// 钉在元素选框上的那个自己反向缩放，入场的每一帧都得带着它。
	render({});
	const onCanvas = host.querySelector(".astravia-design-note-surface");
	if (!onCanvas) throw new Error("popover not rendered");
	expect(entryKeyframes(onCanvas)).toContain("--astravia-design-lscale");
});

it("选中 frame 里的元素时徽标照旧钉在元素选框上", () => {
	const slot = document.createElement("div");
	render({ open: false, slot });
	expect(host.querySelector("button")?.textContent).toBe("canvas.ask.badge");
	expect(slot.childElementCount).toBe(0);
});
