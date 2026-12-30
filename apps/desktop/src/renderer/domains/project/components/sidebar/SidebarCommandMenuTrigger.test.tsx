// @vitest-environment jsdom
import { commandMenuOpenAtom } from "@shared/store/atoms";
import { attentionSessionPathsAtom } from "@shared/store/attention-sessions-atoms";
import { pendingInteractionPathsAtom } from "@shared/store/pending-interactions-atoms";
import { runningSessionPathsAtom, swarmWorkingSessionPathsAtom } from "@shared/store/running-sessions-atoms";
import common from "@/shared/i18n/locales/en/common.json";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createInstance } from "i18next";
import { createStore, Provider } from "jotai";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SidebarCommandMenuTrigger } from "./SidebarCommandMenuTrigger";

const i18n = createInstance();
await i18n.init({ lng: "en", fallbackLng: "en", resources: { en: { common } } });

beforeEach(() => {
	vi.stubGlobal("astravia", {
		config: {
			get: async () => ({ shortcuts: { bindings: {} } }),
			onShortcutsChanged: () => () => {},
		},
	});
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

function renderTrigger() {
	const store = createStore();
	render(
		<I18nextProvider i18n={i18n}>
			<Provider store={store}>
				<SidebarCommandMenuTrigger />
			</Provider>
		</I18nextProvider>,
	);
	return store;
}

const button = () => screen.getByRole("button");
const indicator = () => button().querySelector<HTMLElement>("[data-trigger-indicator]");

describe("SidebarCommandMenuTrigger indicator", () => {
	it("is a button-group item and opens the command menu when clicked", () => {
		const store = renderTrigger();
		expect(button().getAttribute("data-slot")).toBe("button-group-item");

		fireEvent.click(button());
		expect(store.get(commandMenuOpenAtom)).toBe(true);
	});

	it("follows the command menu's active sessions and clears when they are gone", () => {
		const store = renderTrigger();
		expect(button().querySelector("[data-trigger-indicator]")).toBeNull();

		act(() => store.set(runningSessionPathsAtom, new Set(["/a"])));
		expect(indicator()?.dataset.triggerIndicator).toBe("running");
		expect(indicator()?.textContent).toBe("1");
		expect(button().getAttribute("title")).toContain("Running");

		act(() => store.set(attentionSessionPathsAtom, new Set(["/b"])));
		expect(indicator()?.dataset.triggerIndicator).toBe("unread");
		expect(indicator()?.textContent).toBe("2");
		expect(button().getAttribute("title")).toContain("Just finished");

		act(() => store.set(pendingInteractionPathsAtom, new Map([["/a", 1]])));
		expect(indicator()?.dataset.triggerIndicator).toBe("waiting");
		expect(indicator()?.textContent).toBe("2");

		act(() => {
			store.set(runningSessionPathsAtom, new Set());
			store.set(pendingInteractionPathsAtom, new Map());
			store.set(attentionSessionPathsAtom, new Set());
		});
		expect(indicator()).toBeNull();
	});

	it("counts a conversation with working swarm bees as running", () => {
		const store = renderTrigger();

		act(() => store.set(swarmWorkingSessionPathsAtom, new Set(["/queen"])));
		expect(indicator()?.dataset.triggerIndicator).toBe("running");
		expect(indicator()?.textContent).toBe("1");

		act(() => store.set(swarmWorkingSessionPathsAtom, new Set()));
		expect(indicator()).toBeNull();
	});
});
