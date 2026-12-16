// @vitest-environment jsdom

import { createStore } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";

const sse = vi.hoisted(() => ({
	disconnect: vi.fn(),
	connect: vi.fn(),
	onStateChange: vi.fn(() => () => undefined),
}));

const host = vi.hoisted(() => ({
	logout: vi.fn(async () => undefined),
}));

vi.mock("@shared/lib/sse-client", () => ({
	createSSEClient: () => sse,
}));

import { authSignedInAtom, authUserAtom, cloudLogoutAtom, remoteProvidersAtom } from "./auth-atoms";

describe("cloudLogoutAtom", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: {
				auth: {
					logout: host.logout,
				},
			},
		});
	});

	it("清空登录态、通知主进程登出并断开 SSE，但不触碰与本地会话相关的状态", async () => {
		const store = createStore();
		store.set(authSignedInAtom, true);
		store.set(authUserAtom, {
			id: 1,
			username: "u",
			nickname: "n",
			avatar: "",
		});
		store.set(remoteProvidersAtom, { astravia: {} });

		store.set(cloudLogoutAtom);

		expect(store.get(authSignedInAtom)).toBe(false);
		expect(store.get(authUserAtom)).toBeNull();
		expect(store.get(remoteProvidersAtom)).toEqual({});
		expect(sse.disconnect).toHaveBeenCalledOnce();
		await vi.waitFor(() => expect(host.logout).toHaveBeenCalledOnce());
	});

	it("主进程登出失败时仍保持本地已登出状态", async () => {
		host.logout.mockRejectedValueOnce(new Error("network down"));
		const store = createStore();
		store.set(authSignedInAtom, true);

		store.set(cloudLogoutAtom);

		await vi.waitFor(() => expect(host.logout).toHaveBeenCalledOnce());
		expect(store.get(authSignedInAtom)).toBe(false);
	});
});
