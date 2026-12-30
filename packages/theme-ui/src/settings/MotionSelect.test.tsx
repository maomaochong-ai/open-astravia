// @vitest-environment jsdom

import { act, type JSX, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { MotionSelect, type MotionSelectOption } from "./MotionSelect";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
globalThis.ResizeObserver ??= class {
	observe(): void {}
	unobserve(): void {}
	disconnect(): void {}
};

let mounted: { root: Root; container: HTMLDivElement } | undefined;

afterEach(() => {
	act(() => mounted?.root.unmount());
	mounted?.container.remove();
	mounted = undefined;
});

function Harness({ initial, options }: { initial: string; options: readonly MotionSelectOption[] }): JSX.Element {
	const [value, setValue] = useState(initial);
	return <MotionSelect value={value} options={options} onValueChange={setValue} aria-label="Model" />;
}

function render(value: string, options: readonly MotionSelectOption[]): HTMLButtonElement {
	const container = document.createElement("div");
	document.body.appendChild(container);
	const root = createRoot(container);
	mounted = { root, container };
	act(() => root.render(<Harness initial={value} options={options} />));
	const trigger = container.querySelector("button");
	if (!trigger) throw new Error("trigger missing");
	return trigger;
}

function openMenu(trigger: HTMLButtonElement): void {
	act(() => {
		trigger.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }));
	});
}

function menu(): HTMLElement | null {
	return document.querySelector<HTMLElement>('[data-slot="dropdown-menu-content"]');
}

function menuItems(root: ParentNode = document): HTMLElement[] {
	return [...root.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
}

const OPTIONS: MotionSelectOption[] = [
	{ value: "auto", label: "Automatic" },
	{ value: "a1", label: "image-1", group: "Service A" },
	{ value: "a2", label: "image-2", group: "Service A" },
	{ value: "b1", label: "image-1", group: "Service B" },
];

describe("MotionSelect menu", () => {
	it("opens the glass dropdown menu, marks the current option and closes after picking another", () => {
		const trigger = render("en", [
			{ value: "en", label: "English" },
			{ value: "zh", label: "Chinese" },
			{ value: "fr", label: "French", disabled: true },
		]);
		openMenu(trigger);

		expect(menu()?.dataset.variant).toBe("glass");
		expect(menuItems().map((item) => item.getAttribute("aria-checked"))).toEqual(["true", "false", "false"]);

		act(() => menuItems()[2]?.click());
		expect(trigger.textContent).toBe("English");

		act(() => menuItems()[1]?.click());
		expect(trigger.textContent).toBe("Chinese");
		expect(menu()).toBeNull();
	});
});

describe("MotionSelect groups", () => {
	it("lists options under their group and selects the picked one", () => {
		const trigger = render("auto", OPTIONS);
		openMenu(trigger);

		const groups = [...document.querySelectorAll('[role="group"][aria-label]')];
		expect(groups.map((group) => group.getAttribute("aria-label"))).toEqual(["Service A", "Service B"]);
		expect(groups.map((group) => menuItems(group).length)).toEqual([2, 1]);

		act(() => menuItems(groups[1])[0]?.click());
		expect(trigger.textContent).toBe("Service B · image-1");
	});

	it("names the group on the trigger only when the selected option has one", () => {
		expect(render("b1", OPTIONS).textContent).toBe("Service B · image-1");
		act(() => mounted?.root.unmount());
		mounted?.container.remove();
		expect(render("auto", OPTIONS).textContent).toBe("Automatic");
	});
});
