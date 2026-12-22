// @vitest-environment jsdom
import { activeSessionAtom, SELECTED_MODEL_STORAGE_KEY, selectedModelAtom } from "@shared/store/atoms";
import { localModelsConfigAtom } from "@shared/store/model-catalog-atoms";
import { dismissToast, toastsAtom } from "@shared/store/toast-atoms";
import { act, renderHook } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useNewSessionModelDefault } from "./useNewSessionModelDefault";

const translate = (key: string, params?: Record<string, string>): string =>
	params
		? `${key}${Object.entries(params)
				.map(([name, value]) => ` ${name}=${value}`)
				.join("")}`
		: key;

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: translate }),
}));

const models = {
	providers: { local: { models: [{ id: "first" }, { id: "second" }] } },
};

beforeEach(() => {
	vi.useFakeTimers();
	localStorage.clear();
	const store = getDefaultStore();
	for (const toast of store.get(toastsAtom)) dismissToast(toast.id);
	store.set(toastsAtom, []);
	store.set(activeSessionAtom, null);
	store.set(selectedModelAtom, null);
	store.set(localModelsConfigAtom, null);
});

afterEach(() => {
	const store = getDefaultStore();
	for (const toast of store.get(toastsAtom)) dismissToast(toast.id);
	store.set(toastsAtom, []);
	vi.useRealTimers();
});

describe("new session model initialization", () => {
	it("uses the fixed model after the catalog loads and leaves a later composer choice alone", () => {
		localStorage.setItem(SELECTED_MODEL_STORAGE_KEY, "local/second");
		const store = getDefaultStore();
		renderHook(({ enabled }: { enabled: boolean }) => useNewSessionModelDefault(enabled), {
			initialProps: { enabled: true },
		});

		act(() => store.set(localModelsConfigAtom, { ...models, defaultModel: "local/first" }));
		expect(store.get(selectedModelAtom)).toBe("local/first");

		act(() => store.set(selectedModelAtom, "local/second"));
		act(() => store.set(localModelsConfigAtom, { ...models, defaultModel: "local/first" }));
		expect(store.get(selectedModelAtom)).toBe("local/second");
		expect(localStorage.getItem(SELECTED_MODEL_STORAGE_KEY)).toBe("local/second");
	});

	it("resolves a fallback when the remembered model was removed and shows the reason", () => {
		localStorage.setItem(SELECTED_MODEL_STORAGE_KEY, "old/gone");
		const store = getDefaultStore();
		renderHook(() => useNewSessionModelDefault(true));

		act(() => store.set(localModelsConfigAtom, models));

		expect(store.get(selectedModelAtom)).toBe("local/first");
		const toast = store.get(toastsAtom).at(-1);
		expect(toast).toMatchObject({ variant: "info" });
		expect(toast?.message).toContain("old/gone");
		expect(toast?.message).toContain("local/first");

		act(() => {
			vi.advanceTimersByTime(4000);
		});
		expect(store.get(toastsAtom)).toEqual([]);
	});

	it("restores the previous session model when leaving the ordinary chat target", () => {
		localStorage.setItem(SELECTED_MODEL_STORAGE_KEY, "local/second");
		const store = getDefaultStore();
		store.set(activeSessionAtom, { cwd: "/workspace", runtimeId: "runtime", sessionPath: "/sessions/current.jsonl" });
		store.set(selectedModelAtom, "local/second");
		const { rerender } = renderHook(({ enabled }: { enabled: boolean }) => useNewSessionModelDefault(enabled), {
			initialProps: { enabled: true },
		});

		act(() => store.set(localModelsConfigAtom, { ...models, defaultModel: "local/first" }));
		expect(store.get(selectedModelAtom)).toBe("local/first");

		rerender({ enabled: false });
		expect(store.get(selectedModelAtom)).toBe("local/second");

		rerender({ enabled: true });
		expect(store.get(selectedModelAtom)).toBe("local/first");
	});

	it("keeps a manual composer choice when switching targets", () => {
		localStorage.setItem(SELECTED_MODEL_STORAGE_KEY, "local/second");
		const store = getDefaultStore();
		store.set(activeSessionAtom, { cwd: "/workspace", runtimeId: "runtime", sessionPath: "/sessions/current.jsonl" });
		store.set(selectedModelAtom, "local/second");
		const { rerender } = renderHook(({ enabled }: { enabled: boolean }) => useNewSessionModelDefault(enabled), {
			initialProps: { enabled: true },
		});

		act(() => store.set(localModelsConfigAtom, { ...models, defaultModel: "local/first" }));
		act(() => store.set(selectedModelAtom, "local/second"));
		rerender({ enabled: false });
		expect(store.get(selectedModelAtom)).toBe("local/second");

		rerender({ enabled: true });
		expect(store.get(selectedModelAtom)).toBe("local/second");
	});
});
