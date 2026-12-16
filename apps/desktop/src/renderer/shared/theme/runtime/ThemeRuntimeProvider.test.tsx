// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rendererCapabilityHost } from "../../capabilities/renderer-capability-host";
import { registerHostedRouteCapabilityProvider } from "../../hosted-routes/hosted-route-capability-provider";
import { HostedRouteService } from "../../hosted-routes/hosted-route-service";
import { useThemeRuntime } from "./ThemeRuntimeContext";
import { ThemeRuntimeProvider } from "./ThemeRuntimeProvider";

const federation = vi.hoisted(() => ({
	createInstance: vi.fn(),
	loadRemote: vi.fn(),
}));
vi.mock("@module-federation/enhanced/runtime", () => ({ createInstance: federation.createInstance }));

/**
 * Provider 内部用 `await import("./themeLoader")` 做懒加载。动态导入会走 Vite 独立模块图，
 * 拿到的是另一份 themeLoader 实例，与上面那个 mock 不是同一个——它会真的去请求 entryUrl，
 * 于是测试要等 8s 网络失败才转成 error。直接替掉 themeLoader 才能只测 Provider 的接线。
 */
vi.mock("./themeLoader", () => ({
	loadThemePackage: async (theme: { id: string }) => ({
		module: { meta: { id: theme.id, name: "Test", version: "1" } },
		dispose: vi.fn(),
	}),
}));

function ThemeControls(): JSX.Element {
	const theme = useThemeRuntime();
	return (
		<>
			<output>
				{theme.activeThemeId}:{theme.status}
			</output>
			<button onClick={() => void theme.selectTheme("test-theme")}>Select theme</button>
			<button onClick={() => void theme.selectTheme("default")}>Use default</button>
		</>
	);
}

let disposeProvider = () => {};
beforeEach(() => {
	disposeProvider = registerHostedRouteCapabilityProvider(rendererCapabilityHost, new HostedRouteService()).dispose;
});

afterEach(() => {
	cleanup();
	disposeProvider();
	localStorage.clear();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

describe("theme startup", () => {
	it("shows default content without the remote runtime, then switches to a remote theme and back", async () => {
		const themePackage = {
			id: "test-theme",
			source: "builtin",
			version: "1",
			sdkVersion: "1",
			displayName: "Test",
			entryUrl: "https://theme.invalid/remoteEntry.js",
			styleUrls: [],
			moduleFederation: { remoteName: "test_theme", expose: "./theme" },
		};
		const listThemes = vi.fn().mockResolvedValue([themePackage]);
		vi.stubGlobal("astravia", { themes: { list: listThemes } });
		render(
			<ThemeRuntimeProvider>
				<ThemeControls />
			</ThemeRuntimeProvider>,
		);
		await screen.findByText("default:ready");
		// 默认主题不需要拉主题列表，也不需要加载远程运行时。
		expect(listThemes).not.toHaveBeenCalled();
		expect(federation.createInstance).not.toHaveBeenCalled();
		expect(federation.loadRemote).not.toHaveBeenCalled();
		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: "Select theme" }));
			await vi.dynamicImportSettled();
		});
		await screen.findByText("test-theme:ready");
		expect(listThemes).toHaveBeenCalledTimes(1);
		await act(async () => fireEvent.click(screen.getByRole("button", { name: "Use default" })));
		await screen.findByText("default:ready");
		expect(localStorage.getItem("astravia-ui-theme")).toBe("default");
	}, 30_000);

	it("recovers a missing saved theme without importing a remote runtime", async () => {
		localStorage.setItem("astravia-ui-theme", "missing");
		vi.stubGlobal("astravia", { themes: { list: vi.fn().mockResolvedValue([]) } });
		render(
			<ThemeRuntimeProvider>
				<ThemeControls />
			</ThemeRuntimeProvider>,
		);
		await waitFor(() => expect(screen.getByText("default:error")).toBeTruthy());
		expect(federation.createInstance).not.toHaveBeenCalled();
		expect(localStorage.getItem("astravia-ui-theme")).toBe("default");
	});
});
