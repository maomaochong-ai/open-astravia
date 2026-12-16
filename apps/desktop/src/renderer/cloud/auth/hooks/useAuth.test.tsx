// @vitest-environment jsdom

import type { DesktopApi } from "@preload/api";
import { act, renderHook, waitFor } from "@testing-library/react";
import { Provider, createStore } from "jotai";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	fetchCurrentUser: vi.fn(),
	onUnauthorized: vi.fn(),
	useSSEEvent: vi.fn(),
	revalidate: vi.fn(),
	reset: vi.fn(),
	setProductAnalyticsUser: vi.fn(),
	getSessionState: vi.fn(),
	getServerUrl: vi.fn(),
	onOAuthCallback: vi.fn(),
	onHostUnauthorized: vi.fn(),
	logout: vi.fn(),
	getSubscriptionStatus: vi.fn(),
	sseConnect: vi.fn(),
	sseDisconnect: vi.fn(),
}));

vi.mock("@shared/hooks/useSSEEvent", () => ({ useSSEEvent: mocks.useSSEEvent }));
vi.mock("@shared/lib/api", () => ({
	fetchCurrentUser: mocks.fetchCurrentUser,
	onUnauthorized: mocks.onUnauthorized,
}));
vi.mock("@shared/store/model-catalog", () => ({
	modelCatalog: { revalidate: mocks.revalidate, reset: mocks.reset },
}));
vi.mock("../../../telemetry/product-analytics", () => ({
	setProductAnalyticsUser: mocks.setProductAnalyticsUser,
}));

import { useAuth } from "./useAuth";
import {
	authSignedInAtom,
	authUserAtom,
	loginPopoverOpenAtom,
	remoteProvidersAtom,
	sseClientAtom,
} from "@shared/store/atoms";

const user = { id: 7, username: "alice", nickname: "Alice", avatar: "" };

function wrapperFor(store: ReturnType<typeof createStore>) {
	return function Wrapper({ children }: { children: ReactNode }) {
		return <Provider store={store}>{children}</Provider>;
	};
}

function installAstraviaStub() {
	const sseClient = {
		connect: mocks.sseConnect,
		disconnect: mocks.sseDisconnect,
		onStateChange: vi.fn(() => () => undefined),
	};
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			auth: {
				getSessionState: mocks.getSessionState,
				logout: mocks.logout,
				onOAuthCallback: mocks.onOAuthCallback,
				onUnauthorized: mocks.onHostUnauthorized,
			},
			settings: {
				getServerUrl: mocks.getServerUrl,
			},
			subscription: { getStatus: mocks.getSubscriptionStatus },
		} as unknown as DesktopApi,
	});
	return sseClient;
}

describe("useAuth 登录态同步", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.getSessionState.mockResolvedValue({ signedIn: false });
		mocks.getServerUrl.mockResolvedValue("https://api.example.test");
		mocks.getSubscriptionStatus.mockResolvedValue({ status: null });
		mocks.fetchCurrentUser.mockResolvedValue(user);
		mocks.onUnauthorized.mockImplementation(() => () => undefined);
		mocks.onOAuthCallback.mockImplementation(() => () => undefined);
		mocks.onHostUnauthorized.mockImplementation(() => () => undefined);
		mocks.logout.mockResolvedValue(undefined);
	});

	it("挂载时向主进程询问会话并拉取用户", async () => {
		mocks.getSessionState.mockResolvedValue({ signedIn: true });
		const sseClient = installAstraviaStub();
		const store = createStore();
		store.set(sseClientAtom, sseClient as never);

		renderHook(() => useAuth(), { wrapper: wrapperFor(store) });

		await waitFor(() => expect(store.get(authSignedInAtom)).toBe(true));
		expect(mocks.fetchCurrentUser).toHaveBeenCalledWith();
		await waitFor(() => expect(store.get(authUserAtom)).toEqual(user));
		expect(store.get(remoteProvidersAtom)).toEqual({});
	});

	it("收到授权回调后切登录态并拉取用户", async () => {
		let emitOAuthCallback: (() => void) | undefined;
		mocks.onOAuthCallback.mockImplementation((handler: () => void) => {
			emitOAuthCallback = handler;
			return () => undefined;
		});
		const sseClient = installAstraviaStub();
		const store = createStore();
		store.set(sseClientAtom, sseClient as never);
		store.set(loginPopoverOpenAtom, true);

		renderHook(() => useAuth(), { wrapper: wrapperFor(store) });
		await waitFor(() => expect(mocks.getSessionState).toHaveBeenCalledTimes(1));

		act(() => emitOAuthCallback?.());

		await waitFor(() => expect(store.get(authSignedInAtom)).toBe(true));
		expect(store.get(loginPopoverOpenAtom)).toBe(false);
		expect(mocks.fetchCurrentUser).toHaveBeenCalledWith();
		await waitFor(() => expect(store.get(authUserAtom)).toEqual(user));
	});

	it("收到主进程未授权通知时登出", async () => {
		let emitUnauthorized: (() => void) | undefined;
		mocks.onHostUnauthorized.mockImplementation((handler: () => void) => {
			emitUnauthorized = handler;
			return () => undefined;
		});
		mocks.getSessionState.mockResolvedValue({ signedIn: true });
		const sseClient = installAstraviaStub();
		const store = createStore();
		store.set(sseClientAtom, sseClient as never);

		renderHook(() => useAuth(), { wrapper: wrapperFor(store) });
		await waitFor(() => expect(store.get(authSignedInAtom)).toBe(true));

		act(() => emitUnauthorized?.());

		expect(store.get(authSignedInAtom)).toBe(false);
		expect(mocks.logout).toHaveBeenCalledOnce();
	});
});
