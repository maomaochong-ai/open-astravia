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

const OPTIONS: MotionSelectOption[] = [
	{ value: "auto", label: "Automatic" },
	{ value: "a1", label: "image-1", group: "Service A" },
	{ value: "a2", label: "image-2", group: "Service A" },
	{ value: "b1", label: "image-1", group: "Service B" },
];

describe("MotionSelect groups", () => {
	it("lists options under their group and selects the picked one", () => {
		const trigger = render("auto", OPTIONS);
		act(() => trigger.click());

		const groups = [...document.querySelectorAll('[role="group"]')];
		expect(groups.map((group) => group.getAttribute("aria-label"))).toEqual(["Service A", "Service B"]);
		expect(groups.map((group) => group.querySelectorAll("button").length)).toEqual([2, 1]);

		act(() => groups[1]?.querySelector("button")?.click());
		expect(trigger.textContent).toBe("Service B · image-1");
	});

	it("names the group on the trigger only when the selected option has one", () => {
		expect(render("b1", OPTIONS).textContent).toBe("Service B · image-1");
		act(() => mounted?.root.unmount());
		mounted?.container.remove();
		expect(render("auto", OPTIONS).textContent).toBe("Automatic");
	});
});
