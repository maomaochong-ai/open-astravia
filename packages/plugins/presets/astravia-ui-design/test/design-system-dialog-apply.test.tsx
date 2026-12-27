import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key, locale: "zh" }),
}));

const { applyDesignSystem, designMdExists } = vi.hoisted(() => ({
	applyDesignSystem: vi.fn(),
	designMdExists: vi.fn(),
}));

vi.mock("../src/design-systems/apply", () => ({
	applyDesignSystem,
	buildRestylePrompt: vi.fn(() => "prompt"),
	designMdExists,
	hasBackup: vi.fn(async () => false),
	readAppliedSystemId: vi.fn(async () => null),
	restoreBackup: vi.fn(async () => {}),
}));

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { DesignSystemDialog } from "../src/canvas/DesignSystemDialog";
import { resetDesignSystems, setDesignSystems } from "../src/design-systems/registry";
import type { DesignSystem } from "../src/design-systems/types";
import { setPluginCtx } from "../src/plugin-context";

class ImmediateIntersectionObserver {
	constructor(private readonly callback: (entries: { isIntersecting: boolean }[]) => void) {}
	observe(): void {
		this.callback([{ isIntersecting: true }]);
	}
	disconnect(): void {}
	unobserve(): void {}
}
vi.stubGlobal("IntersectionObserver", ImmediateIntersectionObserver);

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const system: DesignSystem = {
	id: "demo",
	name: "Demo",
	category: "dev",
	vibe: "dark",
	blurb: "blurb",
	resources: [],
	themeCss: "@theme { --color-primary: #000; }",
	designMd: "# Demo",
};

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
	applyDesignSystem.mockClear();
	applyDesignSystem.mockResolvedValue({
		mode: "direct",
		frames: [],
		astraviaDesignPath: "/tmp/design.astd",
		dirPath: "/tmp/design.astd",
	});
	designMdExists.mockClear();
	designMdExists.mockResolvedValue(true);
	setDesignSystems([system]);
	setPluginCtx({
		fs: {},
		conversation: { sendPrompt: vi.fn(async () => {}) },
		i18n: { locale: "zh" },
		ui: { notify: vi.fn() },
	} as never);
	host = document.createElement("div");
	document.body.appendChild(host);
	root = createRoot(host);
});

afterEach(() => {
	act(() => root.unmount());
	host.remove();
	document.body.innerHTML = "";
	resetDesignSystems();
});

function byText(text: string): HTMLElement {
	const element = [...document.body.querySelectorAll<HTMLElement>("button")].find(
		(candidate) => candidate.textContent === text,
	);
	if (!element) throw new Error(`missing button: ${text}`);
	return element;
}

function click(target: HTMLElement): void {
	act(() => {
		target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
	});
}

describe("DesignSystemDialog apply flow", () => {
	it("renders the overwrite confirmation inside the dialog and applies on confirm", async () => {
		const onClose = vi.fn();
		await act(async () => {
			root.render(
				<DesignSystemDialog
					session={
						{
							dirPath: "/tmp/design.astd",
							astraviaDesignPath: "/tmp/design.astd",
							manifest: { frames: [] },
						} as never
					}
					open
					onClose={onClose}
				/>,
			);
		});

		const dialog = document.body.querySelector<HTMLElement>("[role=dialog]");
		const tile = [...document.body.querySelectorAll<HTMLElement>("[role=dialog] .grid > button")][0];
		click(tile);
		click(byText("ds.apply.named"));
		await act(async () => {
			await Promise.resolve();
		});

		const confirm = document.body.querySelector<HTMLElement>("[role=alertdialog]");
		expect(confirm).not.toBeNull();
		expect(dialog?.contains(confirm ?? null)).toBe(true);
		expect(onClose).not.toHaveBeenCalled();
		const confirmButton = [...(confirm?.querySelectorAll<HTMLElement>("button") ?? [])].find(
			(candidate) => candidate.textContent === "ds.confirm.apply",
		);
		expect(confirmButton).not.toBeUndefined();
		click(confirmButton as HTMLElement);

		await act(async () => {
			await Promise.resolve();
		});
		expect(applyDesignSystem).toHaveBeenCalledWith(expect.anything(), "/tmp/design.astd", "demo");
		expect(onClose).toHaveBeenCalledTimes(1);
	});
});
