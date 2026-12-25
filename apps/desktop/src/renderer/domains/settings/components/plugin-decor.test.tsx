// @vitest-environment jsdom
/**
 * 插件随包的背景与装饰件：在外观设置里挑选 → 页面换上 → 重启仍在 → 停用插件回落默认 →
 * 重新启用恢复。设置页、新会话页与对话页都用真实组件，只替掉与此无关的宿主能力。
 */
import type { InstalledPlugin } from "@preload/api";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createStore, Provider } from "jotai";
import { createElement } from "react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key, i18n: { exists: () => true } }),
}));
vi.mock("@shared/i18n", () => ({ i18n: { t: (key: string) => key } }));
vi.mock("@shared/theme/runtime", () => ({
	useThemeRuntime: () => ({ activeThemeId: "default", availableThemes: [], selectTheme: vi.fn(), status: "ready" }),
}));
vi.mock("@domains/activity-panel/components/ActivityPanel", () => ({
	ActivityPanel: () => null,
	CurrentScenarioActivityPanel: () => null,
}));
vi.mock("@domains/bottom-panel/components/BottomPanelHost", () => ({ BottomPanelHost: () => null }));
vi.mock("@domains/conversation/components/ChatExportHost", () => ({ ChatExportHost: () => null }));
// jsdom 量不出宽度，装饰件会按「放不下」处理；这里给足宽度。
vi.mock("@domains/conversation/components/new-session/useSlotWidth", () => ({
	useSlotWidth: () => ({ ref: { current: null }, width: 900 }),
}));

const image = (name: string) => ({ light: `astravia-plugin://decor/${name}-light.svg`, dark: `astravia-plugin://decor/${name}-dark.svg` });

function decorPack(overrides: Partial<InstalledPlugin> = {}): InstalledPlugin {
	return {
		id: "decor",
		name: "Decor Pack",
		enabled: true,
		defaultLocale: "en",
		locales: { en: { snow: "Snow" } },
		backgrounds: [
			{ id: "snow", label: "%snow%", image: image("snow"), fit: "tile", opacity: 0.3, surfaces: ["new-session"] },
			{ id: "fjord", label: "Fjord", image: image("fjord"), fit: "cover", opacity: 0.5, surfaces: ["chat"] },
		],
		ornaments: [{ id: "pine", label: "Pine", image: image("pine"), width: 72, overlap: 2 }],
		...overrides,
	} as InstalledPlugin;
}

let listPlugins: () => Promise<InstalledPlugin[]>;
let notifyPluginsChanged: () => void = () => {};

/** 每次都重新加载模块，等同于应用重启：内存状态清空，只剩 localStorage。 */
async function launch() {
	vi.resetModules();
	const { AppearanceSettingsView } = await import("./AppearanceSettingsView");
	const { useAppearanceSettingsModel } = await import("./useAppearanceSettingsModel");
	const { PluginAppearanceBridge } = await import("@shared/theme/PluginAppearanceBridge");
	const { NewSessionBackground } = await import("@domains/conversation/components/new-session/NewSessionBackground");
	const { HeroOrnamentSlot } = await import(
		"@domains/conversation/components/new-session/ornament/HeroOrnamentSlot"
	);
	const { DefaultChatView } = await import("@domains/conversation/components/chat-view/DefaultChatView");
	const Settings = () => createElement(AppearanceSettingsView, { model: useAppearanceSettingsModel() });

	const view = render(
		<Provider store={createStore()}>
			<PluginAppearanceBridge />
			<Settings />
			<section aria-label="new session">
				<NewSessionBackground />
				<HeroOrnamentSlot autoplay={false} mounted />
			</section>
			<section aria-label="chat">
				<DefaultChatView messages={[]} workspace={{ id: "c", cwd: null, runtimeIds: [] }} workSurface={null}>
					<div />
				</DefaultChatView>
			</section>
		</Provider>,
	);
	await act(async () => {});
	return view;
}

const page = (name: "new session" | "chat") => screen.getByRole("region", { name });
const backgroundOf = (name: "new session" | "chat") =>
	page(name).querySelector<HTMLElement>("[data-plugin-background]")?.style;
const hasDefaultDoodle = (name: "new session" | "chat") => page(name).querySelector("[data-chat-doodle]") !== null;

async function pick(setting: string, option: string): Promise<void> {
	const user = userEvent.setup();
	await user.click(screen.getByRole("button", { name: setting }));
	const matches = await screen.findAllByRole("button", { name: new RegExp(`^${option}`) });
	await user.click(matches.at(-1) as HTMLElement);
	await user.keyboard("{Escape}");
}

async function pickEverything(): Promise<void> {
	await pick("section_appearance-texture", "Snow");
	await pick("section_appearance-ornament", "Pine");
	await pick("chatAppearanceBackground", "Fjord");
}

async function changePlugins(plugins: InstalledPlugin[]): Promise<void> {
	listPlugins = async () => plugins;
	await act(async () => notifyPluginsChanged());
}

// 首次编译设置页与对话页要几秒，先编译好，别算进第一个用例的时限里。
beforeAll(async () => {
	await import("./AppearanceSettingsView");
	await import("@domains/conversation/components/chat-view/DefaultChatView");
}, 60_000);

beforeEach(() => {
	localStorage.clear();
	listPlugins = async () => [decorPack()];
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			i18n: { onLanguageChanged: () => () => {} },
			appIcon: { get: async () => "default", onChanged: () => () => {} },
			uiZoom: { get: async () => 1, onChanged: () => () => {} },
			plugins: {
				list: () => listPlugins(),
				onPluginsChanged: (listener: () => void) => {
					notifyPluginsChanged = listener;
					return () => {};
				},
			},
		},
	});
});

describe("插件随包的背景与装饰件", () => {
	it("在设置里挑选后，新会话页与对话页各自换上", async () => {
		await launch();
		await pickEverything();

		expect(backgroundOf("new session")?.backgroundImage).toContain("snow-dark.svg");
		expect(backgroundOf("new session")?.backgroundRepeat).toBe("repeat");
		expect(backgroundOf("chat")?.backgroundImage).toContain("fjord-dark.svg");
		expect(backgroundOf("chat")?.backgroundSize).toBe("cover");
		expect(within(page("new session")).getByTestId("plugin-ornament").getAttribute("src")).toContain("pine-dark.svg");
		expect(hasDefaultDoodle("new session")).toBe(false);
		expect(hasDefaultDoodle("chat")).toBe(false);
	}, 30_000);

	it("背景只出现在它声明的页面的选项里", async () => {
		await launch();
		await userEvent.click(screen.getByRole("button", { name: "section_appearance-texture" }));

		expect(await screen.findByRole("button", { name: /^Snow/ })).toBeTruthy();
		expect(screen.queryByRole("button", { name: /^Fjord/ })).toBeNull();
	}, 30_000);

	it("重启后在插件列表到达前先留空，不闪默认纹理；到达后恢复选择", async () => {
		const session = await launch();
		await pickEverything();
		session.unmount();

		let arrive: (plugins: InstalledPlugin[]) => void = () => {};
		listPlugins = () => new Promise((resolve) => (arrive = resolve));
		await launch();
		expect(backgroundOf("new session")).toBeUndefined();
		expect(hasDefaultDoodle("new session")).toBe(false);
		expect(hasDefaultDoodle("chat")).toBe(false);

		await act(async () => arrive([decorPack()]));
		expect(backgroundOf("new session")?.backgroundImage).toContain("snow-dark.svg");
		expect(backgroundOf("chat")?.backgroundImage).toContain("fjord-dark.svg");
	}, 30_000);

	it("停用插件时回落默认，重新启用后恢复原来的选择", async () => {
		await launch();
		await pickEverything();

		await changePlugins([decorPack({ enabled: false })]);
		expect(hasDefaultDoodle("new session")).toBe(true);
		// 本仓聊天背景默认「无」，停用插件后回落到不铺墙纸。
		expect(hasDefaultDoodle("chat")).toBe(false);
		expect(backgroundOf("chat")).toBeUndefined();
		expect(screen.queryByTestId("plugin-ornament")).toBeNull();
		expect(screen.getByRole("button", { name: "section_appearance-texture" }).textContent).toBe("textureDoodleTitle");

		await changePlugins([decorPack()]);
		expect(backgroundOf("new session")?.backgroundImage).toContain("snow-dark.svg");
		expect(screen.getByTestId("plugin-ornament")).toBeTruthy();
	}, 30_000);

	it("插件列表读取失败时回落默认，而不是一直空着", async () => {
		localStorage.setItem("astravia-new-session-texture", "decor/snow");
		vi.spyOn(console, "error").mockImplementation(() => {});
		listPlugins = () => Promise.reject(new Error("offline"));
		await launch();

		await waitFor(() => expect(hasDefaultDoodle("new session")).toBe(true));
	}, 30_000);
});
