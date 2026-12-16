// @vitest-environment jsdom

import { chatMessagesAtom } from "@shared/store/chat-atoms";
import { getDefaultStore } from "jotai";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ContextRingModel } from "../hooks/useContextRingModel";
import type { ContextRingDetailsModel } from "../services/context-ring-details";
import { ContextRing } from "./ContextRing";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const contextRingCapture = vi.hoisted(() => ({
	includeDetails: [] as boolean[],
	details: null as unknown,
}));

vi.mock("../hooks/useContextRingModel", () => ({
	useContextRingModel: (includeDetails: boolean) => {
		contextRingCapture.includeDetails.push(includeDetails);
		return {
			percent: 25,
			offset: 10,
			color: "currentColor",
			isCompacting: false,
			tooltip: "Context 25% used",
			hint: { title: "Context", value: "25%", detail: "25k / 100k tokens", percent: 25 },
			details: includeDetails ? contextRingCapture.details : null,
		};
	},
}));

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
}));

vi.mock("@astravia-org/theme-ui/chat/ContextRingView", () => ({
	ContextRingView: () => createElement("span", { "data-testid": "context-ring-view" }),
}));

const model: ContextRingModel = {
	percent: 25,
	offset: 10,
	color: "currentColor",
	isCompacting: false,
	tooltip: "Context 25% used",
	hint: { title: "Context", value: "25%", detail: "25k / 100k tokens", percent: 25 },
	details: null,
};

describe("ContextRing", () => {
	beforeEach(() => {
		contextRingCapture.includeDetails = [];
		contextRingCapture.details = null;
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe() {}
				unobserve() {}
				disconnect() {}
			},
		);
	});
	afterEach(() => {
		vi.unstubAllGlobals();
		getDefaultStore().set(chatMessagesAtom, []);
	});

	it("shows what the session has cost so far, and nothing when no call was priced", async () => {
		const first = render();
		await open(first.container);
		expect(stage()?.textContent).not.toContain("contextRing.details.sessionCost");
		await first.unmount();

		getDefaultStore().set(chatMessagesAtom, [
			agentMessage("a1", [0.004, 0.0083]),
			agentMessage("a2", [1.5]),
		] as never);
		const second = render();
		await open(second.container);
		expect(stage()?.textContent).toContain("contextRing.details.sessionCost");
		expect(stage()?.textContent).toContain("$1.51");
		await second.unmount();
	});

	it("builds and renders details only after the user opens the stage", async () => {
		const { container, unmount } = render();

		expect(trigger(container).getAttribute("aria-label")).toBe("Context 25% used");
		expect(stage()).toBeNull();
		expect(contextRingCapture.includeDetails).toHaveLength(0);

		await open(container);

		expect(stage()?.textContent).toContain("contextRing.details.unavailableAfterRestart");
		expect(contextRingCapture.includeDetails).toHaveLength(0);

		await unmount();
	});

	it("opens the composition on a stage named by its title and closes with the round button", async () => {
		const { container, unmount } = render({ ...model, details: details() });
		await open(container);

		expect(document.querySelector('[role="dialog"]')?.getAttribute("aria-labelledby")).toBeTruthy();
		expect(stage()?.textContent).toContain("contextRing.details.stageTitle");
		expect(stage()?.textContent).toContain("25%");

		await act(async () => click(document.body, '[aria-label="contextRing.details.close"]'));
		expect(stage()).toBeNull();

		await unmount();
	});

	it("renders actual context usage with calibrated group tokens and normalized composition", async () => {
		const { container, unmount } = render({ ...model, details: details() });

		await open(container);

		// 两个分项占估算构成的 25% 与 75%，合计 100%。
		const widths = [...(stage()?.querySelectorAll<HTMLElement>("button[aria-label^='group:']") ?? [])].map(
			(node) => node.style.width,
		);
		expect(widths).toEqual(["25%", "75%"]);
		const text = stage()?.textContent ?? "";
		expect(text).toContain("8");
		expect(text).toContain("24");
		expect(text).toContain("contextRing.details.actual");
		expect(text).toContain("32 / 400");
		expect(text).toContain("openai/gpt-test");
		expect(text).not.toContain("≈");

		await unmount();
	});

	it("opens the selected group as a second pane and returns to the overview", async () => {
		const { container, unmount } = render({ ...model, details: details() });
		await open(container);

		await act(async () => click(document.body, '[aria-label="group:tools"]'));

		expect(stage()?.textContent).toContain("tool:read");
		expect(stage()?.textContent).not.toContain("group:conversation");

		await act(async () => click(document.body, '[aria-label="contextRing.details.back"]'));

		expect(stage()?.textContent).toContain("group:conversation");
		expect(stage()?.textContent).not.toContain("tool:read");

		await unmount();
	});

	it("resets to the overview when the stage closes", async () => {
		const { container, unmount } = render({ ...model, details: details() });
		await open(container);
		await act(async () => click(document.body, '[aria-label="group:tools"]'));

		await act(async () => click(document.body, '[aria-label="contextRing.details.close"]'));
		await open(container);

		expect(stage()?.textContent).toContain("group:conversation");
		expect(stage()?.textContent).not.toContain("tool:read");

		await unmount();
	});
});

function agentMessage(id: string, costs: readonly number[]) {
	return { id, kind: "agent", usages: costs.map((total) => ({ cost: { total } })) };
}

function stage(): HTMLElement | null {
	return document.querySelector<HTMLElement>('[data-slot="dialog-stage"]');
}

function trigger(container: HTMLElement): HTMLButtonElement {
	const button = container.querySelector<HTMLButtonElement>("button[aria-label]");
	if (!button) throw new Error("missing trigger");
	return button;
}

async function open(container: HTMLElement): Promise<void> {
	await act(async () => trigger(container).click());
}

function render(ringModel: ContextRingModel | null = model): { container: HTMLElement; unmount: () => Promise<void> } {
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	act(() => {
		root.render(createElement(ContextRing, { model: ringModel }));
	});
	return {
		container,
		unmount: async () => {
			await act(async () => root.unmount());
			container.remove();
		},
	};
}

function click(container: HTMLElement, selector: string): void {
	const target = container.querySelector<HTMLElement>(selector);
	if (!target) throw new Error(`missing element: ${selector}`);
	target.click();
}

function details(): ContextRingDetailsModel {
	return {
		phase: "completed",
		model: "openai/gpt-test",
		actualTokens: "32",
		windowLabel: "400",
		groups: [
			{
				id: "tools",
				title: "group:tools",
				tokens: "8",
				share: "25.0%",
				tokenCount: 10,
				itemCount: 1,
				unknownCount: 0,
				sections: [
					{
						id: "tool:read",
						title: "tool:read",
						metadata: "owner:runtime",
						tokens: "8",
						share: "25.0%",
						tokenCount: 10,
						itemCount: 1,
						unknownCount: 0,
					},
				],
			},
			{
				id: "conversation",
				title: "group:conversation",
				tokens: "24",
				share: "75.0%",
				tokenCount: 30,
				itemCount: 1,
				unknownCount: 0,
				sections: [],
			},
		],
	};
}
