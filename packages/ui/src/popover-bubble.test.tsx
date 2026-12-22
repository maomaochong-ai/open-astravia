// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, test } from "vitest";
import { Popover, PopoverBubbleContent, PopoverTrigger } from "./popover";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
	document.body.replaceChildren();
});

async function mount(node: React.ReactNode): Promise<void> {
	const app = document.createElement("div");
	document.body.append(app);
	await act(async () => {
		createRoot(app).render(node);
	});
}

const bubble = () => document.querySelector<HTMLElement>("[data-slot=popover-bubble]");

describe("PopoverBubbleContent", () => {
	test("opens on click as the tooltip bubble: above by default, glass, one outline with its arrow", async () => {
		await mount(
			<Popover>
				<PopoverTrigger>open</PopoverTrigger>
				<PopoverBubbleContent className="w-64 p-3">
					<button type="button">inside</button>
				</PopoverBubbleContent>
			</Popover>,
		);
		expect(bubble()).toBeNull();
		await act(async () => document.querySelector<HTMLButtonElement>("button")?.click());
		expect(bubble()?.dataset.side).toBe("top");
		expect(bubble()?.dataset.variant).toBe("glass");
		expect(bubble()?.textContent).toBe("inside");
		const path = bubble()?.querySelector("[data-slot=bubble-shadow] path")?.getAttribute("d");
		expect(path).toBeTruthy();
		expect(bubble()?.querySelector<HTMLElement>("[data-slot=bubble-surface]")?.style.clipPath).toContain(path ?? "");
		// 宽度和内边距由调用方给。
		expect(bubble()?.className).toContain("w-64");
	});

	test("ghost draws only the content", async () => {
		await mount(
			<Popover open>
				<PopoverTrigger>open</PopoverTrigger>
				<PopoverBubbleContent variant="ghost">plain</PopoverBubbleContent>
			</Popover>,
		);
		expect(bubble()?.textContent).toBe("plain");
		expect(bubble()?.querySelector("svg, [data-slot=bubble-surface]")).toBeNull();
	});
});
