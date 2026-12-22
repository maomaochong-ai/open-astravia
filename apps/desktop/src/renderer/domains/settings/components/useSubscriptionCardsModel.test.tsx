// @vitest-environment jsdom
import { Provider, createStore } from "jotai";
import type { ReactNode } from "react";
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ createWebHandoff: vi.fn() }));
vi.mock("../services/upgrade-handoff", () => api);
vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@shared/store/model-catalog", () => ({
	modelCatalog: { revalidate: vi.fn(async () => undefined) },
}));

import { useSubscriptionCardsModel } from "./useSubscriptionCardsModel";

const openExternal = vi.fn(async (_url: string) => undefined);

function wrapper({ children }: { readonly children: ReactNode }): JSX.Element {
	return <Provider store={createStore()}>{children}</Provider>;
}

describe("useSubscriptionCardsModel 升级入口", () => {
	beforeEach(() => {
		openExternal.mockClear();
		api.createWebHandoff.mockReset();
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: {
				subscription: { getStatus: vi.fn(async () => ({ status: null })) },
				shell: { openExternal },
			},
		});
	});
	afterEach(() => {
		vi.clearAllMocks();
	});

	it("向当前企业后台申请一次性交接码，并在系统浏览器打开 SaaS 升级页", async () => {
		api.createWebHandoff.mockResolvedValue({
			url: "http://127.0.0.1:8790/upgrade?handoff=abc",
			expires_in: 120,
		});
		const { result } = renderHook(() => useSubscriptionCardsModel(), { wrapper });
		result.current.actions.upgrade?.();
		await waitFor(() => expect(api.createWebHandoff).toHaveBeenCalledTimes(1));
		await waitFor(() =>
			expect(openExternal).toHaveBeenCalledWith("http://127.0.0.1:8790/upgrade?handoff=abc"),
		);
	});

	it("申请交接码失败时不打开空地址并提示错误", async () => {
		const warn = vi.spyOn(console, "error").mockImplementation(() => {});
		api.createWebHandoff.mockRejectedValue(new Error("network down"));
		const { result } = renderHook(() => useSubscriptionCardsModel(), { wrapper });
		result.current.actions.upgrade?.();
		await waitFor(() => expect(warn).toHaveBeenCalled());
		expect(openExternal).not.toHaveBeenCalled();
		warn.mockRestore();
	});

	it("交接码尚未返回时重复点击不会重复申请", async () => {
		let resolveHandoff: ((value: { url: string; expires_in: number }) => void) | undefined;
		api.createWebHandoff.mockReturnValue(
			new Promise((resolve) => {
				resolveHandoff = resolve;
			}),
		);
		const { result } = renderHook(() => useSubscriptionCardsModel(), { wrapper });
		result.current.actions.upgrade?.();
		result.current.actions.upgrade?.();
		expect(api.createWebHandoff).toHaveBeenCalledTimes(1);
		resolveHandoff?.({ url: "http://127.0.0.1:8790/upgrade?handoff=abc", expires_in: 120 });
		await waitFor(() => expect(openExternal).toHaveBeenCalledTimes(1));
	});
});
