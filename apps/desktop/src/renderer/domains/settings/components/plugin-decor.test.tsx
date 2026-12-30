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
/** 主进程里记着的应用图标，重启后仍在。 */
let storedAppIcon: string;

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
				<NewSessionBackground layer="page" />
				<NewSessionBackground layer="column" />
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
	storedAppIcon = "default";
	listPlugins = async () => [decorPack()];
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			i18n: { onLanguageChanged: () => () => {} },
			appIcon: {
				get: async () => storedAppIcon,
				set: async (id: string) => {
					storedAppIcon = id;
					return id;
				},
				onChanged: () => () => {},
			},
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
describe("主题搭配", () => {
	const PAIRED = "Winter Decor Pack · colorThemePairing.hint";
	const PLAIN = "Slate Decor Pack";
	const RESTORE = "colorThemePairing.restore";
	const colors = { light: { background: "#ffffff" }, dark: { background: "#101010" } };
	const pack = () =>
		decorPack({
			themes: [
				{ id: "winter", label: "Winter", ...colors, pairing: { newSession: "snow", chat: "fjord", ornament: "pine" } },
				{ id: "slate", label: "Slate", ...colors },
			],
		});
	const chooseTheme = (name: string) => userEvent.click(screen.getByRole("button", { name }));
	const setting = (name: string) => screen.getByRole("button", { name }).textContent;
	const look = () => ({
		texture: setting("section_appearance-texture"),
		chat: setting("chatAppearanceBackground"),
		ornament: setting("section_appearance-ornament"),
	});
	const WINTER = { texture: "Snow", chat: "Fjord", ornament: "Pine" };

	beforeEach(() => {
		Object.defineProperty(window, "matchMedia", {
			configurable: true,
			value: vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
		});
		listPlugins = async () => [pack()];
	});

	it("选中主题时背景与装饰件一起换上，换到没有搭配的主题时恢复自己原来的选择", async () => {
		await launch();
		await pick("section_appearance-texture", "textureGridTitle");
		const own = look();

		await chooseTheme(PAIRED);
		expect(look()).toEqual(WINTER);
		expect(backgroundOf("chat")?.backgroundImage).toContain("fjord");
		expect(screen.queryByRole("button", { name: RESTORE })).toBeNull();

		await chooseTheme(PLAIN);
		expect(look()).toEqual(own);
		expect(screen.queryByText("colorThemePairing.intact")).toBeNull();
	});

	it("手动改过的项保持不动：重选当前主题、重启、换走主题都不会覆盖", async () => {
		const session = await launch();
		const own = look();
		await chooseTheme(PAIRED);
		await pick("section_appearance-texture", "textureGridTitle");
		await chooseTheme(PAIRED);
		expect(look()).toEqual({ ...WINTER, texture: "textureGridTitle" });
		session.unmount();

		await launch();
		expect(look()).toEqual({ ...WINTER, texture: "textureGridTitle" });
		await chooseTheme(PLAIN);
		expect(look()).toEqual({ ...own, texture: "textureGridTitle" });
	});

	it("改乱后一键恢复默认搭配，之后换走主题仍回到选它之前的样子", async () => {
		await launch();
		const own = look();
		await chooseTheme(PAIRED);
		await pick("section_appearance-texture", "textureGridTitle");
		await pick("chatAppearanceBackground", "chatBackgroundNoneTitle");

		await userEvent.click(screen.getByRole("button", { name: RESTORE }));
		expect(look()).toEqual(WINTER);
		expect(screen.queryByRole("button", { name: RESTORE })).toBeNull();

		await chooseTheme(PLAIN);
		expect(look()).toEqual(own);
	});

	it("插件更新后才有搭配：正在用的外观不被改动，但可以一键换上", async () => {
		listPlugins = async () => [decorPack({ themes: [{ id: "winter", label: "Winter", ...colors }] })];
		await launch();
		await chooseTheme("Winter Decor Pack");
		const own = look();

		await changePlugins([pack()]);
		expect(look()).toEqual(own);
		await userEvent.click(screen.getByRole("button", { name: RESTORE }));
		expect(look()).toEqual(WINTER);
	});

	describe("气泡颜色与应用图标", () => {
		const FROST = "decor/frost";
		const bubble = () => document.documentElement.style;
		const iconPack = (pairing: object, overrides: Partial<InstalledPlugin> = {}) =>
			decorPack({
				appIcons: [{ id: "frost", label: "Frost", image: "astravia-plugin://decor/frost.png", path: "frost.png" }],
				themes: [
					{ id: "winter", label: "Winter", ...colors, pairing },
					{ id: "slate", label: "Slate", ...colors },
				],
				...overrides,
			});
		const usePack = (pairing: object) => {
			listPlugins = async () => [iconPack(pairing)];
		};

		it("选中主题时一起换上，离开主题后换回用户自己的颜色和图标", async () => {
			localStorage.setItem("astravia-user-bubble-appearance", JSON.stringify({ shape: "chat", color: "green" }));
			storedAppIcon = "monogram-a";
			usePack({ bubble: { background: "#0B3D91", foreground: "#F0F8FF" }, appIcon: "frost" });
			await launch();

			await chooseTheme(PAIRED);
			expect(bubble().getPropertyValue("--user-bubble-bg")).toBe("#0b3d91");
			expect(bubble().getPropertyValue("--user-bubble-fg")).toBe("#f0f8ff");
			expect(document.documentElement.dataset.userBubbleShape).toBe("chat");
			expect(storedAppIcon).toBe(FROST);
			expect(setting("Frost")).toBe("Frost");

			await chooseTheme(PLAIN);
			expect(document.documentElement.dataset.userBubbleColor).toBe("green");
			expect(storedAppIcon).toBe("monogram-a");
		});

		it("只写背景色时文字自动取看得清的颜色，写预设名时用预设", async () => {
			usePack({ bubble: { background: "#ffffff" } });
			await launch();
			await chooseTheme(PAIRED);
			expect(bubble().getPropertyValue("--user-bubble-fg")).toBe("#1d1d1f");

			await changePlugins([iconPack({ bubble: "blue" })]);
			await userEvent.click(screen.getByRole("button", { name: RESTORE }));
			expect(document.documentElement.dataset.userBubbleColor).toBe("blue");
		});

		it("单独换过的图标不被主题收回；重启后仍记得，恢复搭配再换回来", async () => {
			storedAppIcon = "monogram-m";
			usePack({ bubble: "purple", appIcon: "frost" });
			const session = await launch();
			await chooseTheme(PAIRED);
			await userEvent.click(screen.getByRole("button", { name: "Frost" }));
			await userEvent.click(await screen.findByRole("button", { name: "appIconGroup_classic" }));
			await userEvent.click(await screen.findByRole("button", { name: "appIcon_monogram-m" }));
			session.unmount();

			await launch();
			await userEvent.click(screen.getByRole("button", { name: RESTORE }));
			expect(storedAppIcon).toBe(FROST);
			await chooseTheme(PLAIN);
			expect(storedAppIcon).toBe("monogram-m");
		});

		it("插件图标能单独选；停用插件时显示默认图标，重新启用后恢复", async () => {
			usePack({ bubble: "purple" });
			await launch();
			await userEvent.click(screen.getByRole("button", { name: "appIcon_monogram-m" }));
			const pluginsTab = await screen.findByRole("button", { name: "appIconGroup_plugins" });
			await userEvent.click(pluginsTab);
			await userEvent.click(await screen.findByRole("button", { name: "Frost · Decor Pack" }));
			expect(storedAppIcon).toBe(FROST);

			await changePlugins([iconPack({ bubble: "purple" }, { enabled: false })]);
			expect(screen.getByRole("button", { name: "appIcon_monogram-m" })).toBeTruthy();
			await changePlugins([iconPack({ bubble: "purple" })]);
			expect(setting("Frost")).toBe("Frost");
		});
	});
});
