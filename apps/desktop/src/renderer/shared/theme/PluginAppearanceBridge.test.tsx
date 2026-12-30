// @vitest-environment jsdom
/**
 * 插件主题的用户流程：装好插件 → 在外观里挑中 → 重启后仍是它 → 停用回落默认 → 重新启用恢复。
 */
import type { InstalledPlugin, InstalledPluginTheme } from "@preload/api";
import { PLUGIN_THEME_COLOR_TOKENS, PLUGIN_THEME_SHADOW_TOKENS } from "@astravia-org/plugin-sdk/manifest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/i18n", () => ({ i18n: { t: (key: string) => key } }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const NORD: InstalledPluginTheme = { id: "nord", label: "%nord%", dark: { background: "#2e3440" } };
const PAPER: InstalledPluginTheme = {
	id: "paper",
	label: "Paper",
	light: { background: "#fdf6e3" },
	dark: { background: "#002b36" },
};

let plugins: InstalledPlugin[] = [];
let notifyPluginsChanged: () => void = () => {};

function themePack(overrides: Partial<InstalledPlugin> = {}): InstalledPlugin {
	return {
		id: "theme-pack",
		name: "Theme Pack",
		enabled: true,
		defaultLocale: "en",
		locales: { en: { nord: "Nord" } },
		themes: [NORD, PAPER],
		...overrides,
	} as InstalledPlugin;
}

function background(): string {
	return document.documentElement.style.getPropertyValue("--background");
}

/** 每次调用都重新加载模块，等同于应用重启：内存里的主题表清空，只剩 localStorage。 */
async function launch(): Promise<{ beforePluginsLoad: string; close: () => void }> {
	vi.resetModules();
	document.documentElement.removeAttribute("style");
	const { applyInitialTheme } = await import("./apply.js");
	const { PluginAppearanceBridge } = await import("./PluginAppearanceBridge.js");
	const { useTheme } = await import("../hooks/useTheme.js");
	const { useColorThemes } = await import("../hooks/useColorThemes.js");
	applyInitialTheme();
	const beforePluginsLoad = background();

	function Picker(): JSX.Element {
		const { mode, themeName, setThemeName, setMode } = useTheme();
		return (
			<div>
				<output>{`${themeName}|${mode}`}</output>
				<button onClick={() => void setMode("light")}>to light</button>
				{useColorThemes().map((theme) => (
					<button key={theme.id} onClick={() => setThemeName(theme.id)}>
						{theme.label}
					</button>
				))}
			</div>
		);
	}

	const view = render(
		<Provider store={createStore()}>
			<PluginAppearanceBridge />
			<Picker />
		</Provider>,
	);
	await act(async () => {});
	return { beforePluginsLoad, close: view.unmount };
}

async function changePlugins(next: InstalledPlugin[]): Promise<void> {
	plugins = next;
	await act(async () => notifyPluginsChanged());
}

beforeEach(() => {
	localStorage.clear();
	plugins = [themePack()];
	Object.defineProperty(window, "matchMedia", {
		configurable: true,
		value: vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
	});
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			appIcon: { get: async () => "default", onChanged: () => () => {} },
			plugins: {
				list: async () => plugins,
				onPluginsChanged: (listener: () => void) => {
					notifyPluginsChanged = listener;
					return () => {};
				},
			},
		},
	});
});

describe("plugin color themes", () => {
	it("插件能设置的颜色与宿主主题一致，只有字体留给用户自己选", async () => {
		const { TOKEN_CSS_VAR } = await import("./tokens.js");
		const themable = Object.keys(TOKEN_CSS_VAR).filter((token) => !token.startsWith("font"));
		expect([...PLUGIN_THEME_COLOR_TOKENS, ...PLUGIN_THEME_SHADOW_TOKENS, "radius"].sort()).toEqual(themable.sort());
	}, 30_000);

	it("挑中的插件主题立刻生效，重启后在插件加载前就已上色", async () => {
		const session = await launch();
		fireEvent.click(screen.getByRole("button", { name: "Nord" }));
		expect(background()).toBe("#2e3440");
		expect(screen.getByRole("status").textContent).toBe("theme-pack/nord|dark");
		session.close();

		const restarted = await launch();
		expect(restarted.beforePluginsLoad).toBe("#2e3440");
		expect(screen.getByRole("status").textContent).toBe("theme-pack/nord|dark");
	}, 30_000);

	it("停用插件回落默认主题，跨重启后重新启用会恢复原来的选择", async () => {
		const session = await launch();
		const defaultBackground = background();
		fireEvent.click(screen.getByRole("button", { name: "Nord" }));

		await changePlugins([themePack({ enabled: false })]);
		expect(background()).toBe(defaultBackground);
		expect(screen.getByRole("status").textContent).toBe("mono|dark");
		expect(screen.queryByRole("button", { name: "Nord" })).toBeNull();
		session.close();

		const restarted = await launch();
		expect(restarted.beforePluginsLoad).toBe(defaultBackground);
		await changePlugins([themePack()]);
		expect(background()).toBe("#2e3440");
		expect(screen.getByRole("status").textContent).toBe("theme-pack/nord|dark");
	}, 30_000);

	it("停用期间改选别的主题，重新启用插件不会抢回来", async () => {
		await launch();
		fireEvent.click(screen.getByRole("button", { name: "Nord" }));
		await changePlugins([themePack({ enabled: false })]);
		fireEvent.click(screen.getByRole("button", { name: "settings:colorThemes.sand" }));
		await changePlugins([themePack()]);
		expect(screen.getByRole("status").textContent).toBe("sand|dark");
	}, 30_000);

	it("插件更新了当前主题的颜色，界面跟着更新", async () => {
		await launch();
		fireEvent.click(screen.getByRole("button", { name: "Nord" }));
		await changePlugins([themePack({ themes: [{ ...NORD, dark: { background: "#101010" } }] })]);
		expect(background()).toBe("#101010");
	}, 30_000);

	it("浅色模式下选中只有深色的主题会切到深色；两种都有的主题不动明暗", async () => {
		await launch();
		fireEvent.click(screen.getByRole("button", { name: "to light" }));
		fireEvent.click(screen.getByRole("button", { name: "Paper" }));
		expect(screen.getByRole("status").textContent).toBe("theme-pack/paper|light");
		expect(background()).toBe("#fdf6e3");

		fireEvent.click(screen.getByRole("button", { name: "Nord" }));
		await waitFor(() => expect(screen.getByRole("status").textContent).toBe("theme-pack/nord|dark"));
		expect(background()).toBe("#2e3440");
	}, 30_000);
});
