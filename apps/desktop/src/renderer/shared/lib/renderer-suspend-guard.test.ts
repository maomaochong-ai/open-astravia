// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { installRendererSuspendGuard, shouldBlockRendererSuspension } from "./renderer-suspend-guard";

const baseState = {
	hasUnsavedFileChanges: false,
	hasInputText: false,
	hasInputAttachments: false,
	hasStoredDrafts: false,
	hasPendingSessionTransition: false,
	isEditingMessage: false,
};

describe("shouldBlockRendererSuspension", () => {
	it.each([
		["unsaved file edits", { hasUnsavedFileChanges: true }],
		["typed input", { hasInputText: true }],
		["attachments", { hasInputAttachments: true }],
		["other session drafts", { hasStoredDrafts: true }],
		["pending session transition", { hasPendingSessionTransition: true }],
		["message edit", { isEditingMessage: true }],
	])("blocks suspension for %s", (_label, change) => {
		expect(shouldBlockRendererSuspension({ ...baseState, ...change })).toBe(true);
	});

	it("allows suspension when renderer holds no unsaved work", () => {
		expect(shouldBlockRendererSuspension(baseState)).toBe(false);
	});
});

describe("installRendererSuspendGuard", () => {
	it("reports blocked state changes only when the state flips and resets on cleanup", async () => {
		const reports: boolean[] = [];
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: {
				appLifecycle: {
					setRendererSuspensionBlocked: (blocked: boolean) => {
						reports.push(blocked);
					},
				},
			},
		});
		const { getDefaultStore } = await import("jotai");
		const { inputValueAtom } = await import("@shared/store/chat-atoms");
		const store = getDefaultStore();
		const cleanup = installRendererSuspendGuard();
		expect(reports).toEqual([false]);

		store.set(inputValueAtom, "draft");
		store.set(inputValueAtom, "draft still");
		expect(reports).toEqual([false, true]);
		store.set(inputValueAtom, "");
		expect(reports).toEqual([false, true, false]);

		cleanup();
		expect(reports).toEqual([false, true, false, false]);
	});

	it("does not throw when the host lifecycle bridge is unavailable", async () => {
		delete (window as unknown as { astravia?: unknown }).astravia;
		const { getDefaultStore } = await import("jotai");
		const { inputValueAtom } = await import("@shared/store/chat-atoms");
		const store = getDefaultStore();

		const cleanup = installRendererSuspendGuard();
		expect(() => {
			store.set(inputValueAtom, "draft");
			store.set(inputValueAtom, "");
			cleanup();
		}).not.toThrow();
	});
});
