import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	applyDesignSystem: vi.fn(async () => ({ mode: "direct", frames: [] })),
}));

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key, locale: "zh" }),
}));
vi.mock("../src/plugin-context", () => ({
	getPluginCtx: () => ({ fs: {}, i18n: { locale: "zh" } }),
	notify: vi.fn(),
}));
vi.mock("../src/design-systems/apply", () => ({
	applyDesignSystem: mocks.applyDesignSystem,
	buildRestylePrompt: vi.fn(),
	designMdExists: async () => true,
	hasBackup: async () => false,
	readAppliedSystemId: async () => null,
	restoreBackup: vi.fn(),
}));

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { DesignSystemDialog } from "../src/canvas/DesignSystemDialog";
import { resetDesignSystems, setDesignSystems } from "../src/design-systems/registry";
import type { DesignSession } from "../src/astravia-design/design-session";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const onClose = vi.fn();
const onCanvasPointerDown = vi.fn();

beforeEach(async () => {
	vi.clearAllMocks();
	host = document.createElement("div");
	document.body.appendChild(host);
	root = createRoot(host);
	setDesignSystems([
		{
			id: "a",
			name: "A",
			category: "dev",
			vibe: "dark",
			blurb: "",
			resources: [],
			themeCss: "",
			designMd: "# a",
		},
	]);
	const session = {
		dirPath: "/w",
		astraviaDesignPath: "/w/app.astd",
		manifest: { frames: [{ id: "f1" }] },
	} as unknown as DesignSession;
	await act(async () => {
		root.render(
			// biome-ignore lint/a11y/noStaticElementInteractions: stands in for the canvas root
			<div onPointerDown={onCanvasPointerDown}>
				<DesignSystemDialog session={session} open onClose={onClose} />
			</div>,
		);
	});
	await click(find(".grid > button"));
	await click(buttonIn("[data-slot=dialog-stage]", "ds.apply.named"));
});

afterEach(() => {
	act(() => root.unmount());
	host.remove();
	document.body.innerHTML = "";
	resetDesignSystems();
});

function find(selector: string): HTMLElement {
	const element = document.body.querySelector<HTMLElement>(selector);
	if (!element) throw new Error(`missing element: ${selector}`);
	return element;
}

function buttonIn(scope: string, text: string): HTMLElement {
	const element = [...find(scope).querySelectorAll("button")].find((button) => button.textContent === text);
	if (!element) throw new Error(`missing button: ${text}`);
	return element;
}

/** 顺着祖先找最近一次声明的 pointer-events：none 就是真实浏览器里点不到。 */
function clickable(element: HTMLElement): boolean {
	for (let node: HTMLElement | null = element; node; node = node.parentElement) {
		if (node.style.pointerEvents) return node.style.pointerEvents !== "none";
	}
	return true;
}

async function click(element: HTMLElement): Promise<void> {
	await act(async () => {
		// Radix 在下一个任务里才挂 pointerdown 监听。
		await new Promise((resolve) => setTimeout(resolve, 0));
		element.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
		element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
	});
}

it("舞台锁住 body 指针事件时，确认框的按钮仍能点，点了就应用", async () => {
	expect(document.body.style.pointerEvents).toBe("none");
	const confirm = buttonIn("[role=alertdialog]", "ds.confirm.apply");
	expect(clickable(confirm)).toBe(true);

	await click(confirm);

	expect(mocks.applyDesignSystem).toHaveBeenCalledWith({}, "/w/app.astd", "a");
	expect(onCanvasPointerDown).not.toHaveBeenCalled();
});

it("取消只关确认框，舞台留着", async () => {
	await click(buttonIn("[role=alertdialog]", "ds.confirm.cancel"));

	expect(document.body.querySelector("[role=alertdialog]")).toBeNull();
	expect(document.body.querySelector("[data-slot=dialog-stage]")).not.toBeNull();
	expect(onClose).not.toHaveBeenCalled();
	expect(mocks.applyDesignSystem).not.toHaveBeenCalled();
});

it("Esc 一次只关最上面的确认框", async () => {
	await act(async () => {
		document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
	});

	expect(document.body.querySelector("[role=alertdialog]")).toBeNull();
	expect(onClose).not.toHaveBeenCalled();
});
