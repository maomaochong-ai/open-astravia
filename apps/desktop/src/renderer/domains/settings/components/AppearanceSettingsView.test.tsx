// @vitest-environment jsdom
/**
 * 外观设置页的「新会话页装饰」这块区域：装饰件与纹理收在同一块里，
 * 用户点纹理卡片能把选择交回模型，选中态跟着走。
 */
import { render, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { AppearanceSettingsModel } from "./useAppearanceSettingsModel";

const { renderMarioPreview } = vi.hoisted(() => ({ renderMarioPreview: vi.fn() }));

vi.mock("@shared/components/mario/PixelMarioBlocks", () => ({
	PixelMarioBlocks: () => {
		renderMarioPreview();
		return <div data-testid="mario-preview" />;
	},
}));

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key, i18n: { exists: () => true } }),
}));

// 字体改了用下拉收纳：把 MotionSelect 换成原生 select，就能用真实的选择路径去驱动它。
vi.mock("@astravia-org/theme-ui/settings", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@astravia-org/theme-ui/settings")>();
	return {
		...actual,
		MotionSelect: ({
			value,
			onValueChange,
			options,
			"aria-label": ariaLabel,
		}: {
			value: string;
			onValueChange: (next: string) => void;
			options: readonly { value: string; label: React.ReactNode }[];
			"aria-label"?: string;
		}) => (
			<select aria-label={ariaLabel} value={value} onChange={(event) => onValueChange(event.currentTarget.value)}>
				{options.map((option) => (
					<option key={option.value} value={option.value}>
						{typeof option.label === "string" ? option.label : option.value}
					</option>
				))}
			</select>
		),
	};
});

// jsdom 没有 ResizeObserver，界面大小气泡的尖角定位要用。
vi.stubGlobal(
	"ResizeObserver",
	class {
		observe() {}
		unobserve() {}
		disconnect() {}
	},
);

const { AppearanceSettingsView } = await import("./AppearanceSettingsView.js");

function model(
	overrides: Partial<Omit<AppearanceSettingsModel, "actions">> & {
		actions?: Partial<AppearanceSettingsModel["actions"]>;
	} = {},
): AppearanceSettingsModel {
	return {
		actions: Object.assign(
			{
				changeLanguage: vi.fn(),
				changeMode: vi.fn(),
				changeThemeName: vi.fn(),
				selectUiTheme: vi.fn(),
				setOrnament: vi.fn(),
				setTexture: vi.fn(),
				setCursor: vi.fn(),
				setAppIcon: vi.fn(),
				setFont: vi.fn(),
				setUiZoom: vi.fn(),
				resetUiZoom: vi.fn(),
				setGithubStarVisible: vi.fn(),
			},
			overrides.actions,
		),
		activeUiThemeId: "default",
		labels: {
			colorThemes: { close: "关闭主题", description: "点一下即可换上", viewMore: "查看更多" },
			themePairing: { intact: "已跟随主题", changed: "已单独改过", restore: "恢复默认搭配" },
			newSessionDecorHint: "newSessionDecorHint",
			newSessionDecorTitle: "新会话页装饰",
			ornamentHint: "ornamentHint",
			sections: {
				appIcon: "应用图标",
				language: "语言",
				mode: "外观模式",
				font: "字体",
				ornament: "装饰件",
				texture: "纹理",
				cursor: "鼠标指针",
				chatBackground: "聊天背景",
				theme: "主题颜色",
				uiTheme: "界面主题",
				uiZoom: "界面大小",
			},
			textureHint: "textureHint",
			cursorHint: "cursorHint",
			chatBackgroundHint: "chatBackgroundHint",
			githubStarPrompt: "githubStarPrompt",
			githubStarPromptHint: "githubStarPromptHint",
			title: "外观",
			uiZoomSliderLabel: "界面大小",
			uiZoomReset: "恢复默认大小",
		},
		language: "system",
		languages: [],
		mode: "dark",
		modeOptions: [],
		narrow: true,
		appIconGroups: [
			{
				id: "classic",
				label: "经典",
				options: [{ active: true, id: "monogram-m", label: "默认", preview: "monogram-m.png" }],
			},
			{
				id: "animals",
				label: "动物",
				options: [{ active: false, id: "router", label: "路由", preview: "router.png" }],
			},
			{
				id: "pixel",
				label: "像素",
				options: [{ active: false, id: "coding", label: "编程", preview: "coding.png" }],
			},
		],
		ornamentId: "none",
		ornamentOptions: [{ active: true, hint: "ornamentNoneHint", id: "none", label: "无" }],
		showUiTheme: false,
		githubStarVisible: true,
		textureId: "grid",
		textureOptions: [
			{ active: false, hint: "textureNoneHint", id: "none", label: "无" },
			{ active: true, hint: "textureGridHint", id: "grid", label: "网格" },
		],
		cursorStyle: "default",
		cursorOptions: [
			{ active: true, hint: "cursorDefaultHint", id: "default", label: "默认指针" },
			{ active: false, hint: "cursorStoatHint", id: "stoat", label: "白鼬", preview: "stoat.png" },
		],
		chatBackgroundId: "none",
		chatBackgroundOptions: [{ active: true, hint: "chatBackgroundNoneHint", id: "none", label: "无" }],
		themeName: "default",
		themePairing: null,
		themes: [],
		uiThemes: [],
		uiZoom: { factor: 1, stepIndex: 2, steps: [0.75, 0.9, 1, 1.1, 1.25, 1.5], default: 1 },
		font: "system",
		fontOptions: [
			{ active: true, hint: "uiFontSystemHint", id: "system", label: "系统默认" },
			{ active: false, hint: "uiFontSerifHint", id: "serif", label: "衷线" },
		],
		...overrides,
	};
}

describe("AppearanceSettingsView 的新会话页装饰区域", () => {
	// 整页渲染要挂载主题、字体与装饰预览；CI 上并发跑时 5s 默认值会偶发不够。
	const RENDER_TIMEOUT = 20_000;

	it("图标按风格分组：打开时停在当前图标那组，可切到另一组", async () => {
		const view = render(<AppearanceSettingsView model={model()} />);

		// 当前选的是「默认」（经典组），打开后只看得到经典组那几个。
		await userEvent.click(view.getByRole("button", { name: "默认" }));
		expect(view.getByTitle("默认")).toBeTruthy();
		expect(view.queryByTitle("编程")).toBeNull();

		// 分段器切到像素组后，网格换成场景图标，两组不会同时出现。
		await userEvent.click(view.getByRole("button", { name: "像素" }));
		expect(view.getByTitle("编程")).toBeTruthy();
		expect(view.queryByTitle("默认")).toBeNull();
	}, RENDER_TIMEOUT);

	it("当前图标在动物组时，打开就停在动物组", async () => {
		const view = render(
			<AppearanceSettingsView
				model={model({
					appIconGroups: [
						{
							id: "classic",
							label: "经典",
							options: [{ active: false, id: "monogram-m", label: "默认", preview: "monogram-m.png" }],
						},
						{
							id: "animals",
							label: "动物",
							options: [{ active: true, id: "router", label: "路由", preview: "router.png" }],
						},
						{
							id: "pixel",
							label: "像素",
							options: [{ active: false, id: "coding", label: "编程", preview: "coding.png" }],
						},
					],
				})}
			/>,
		);

		await userEvent.click(view.getByRole("button", { name: "路由" }));
		expect(view.getByTitle("路由")).toBeTruthy();
		expect(view.queryByTitle("默认")).toBeNull();
	}, RENDER_TIMEOUT);

	it("装饰件、纹理与鼠标指针收在同一张卡片里，不与其它分区混排", () => {
		const view = render(<AppearanceSettingsView model={model()} />);

		// 断言分组关系本身（谁归在这条标题之下），不锁具体的盒子。
		expect(view.getByRole("heading", { name: "新会话页装饰" })).toBeTruthy();
		expect(view.getByText("newSessionDecorHint")).toBeTruthy();
		expect(view.getByRole("button", { name: "装饰件" })).toBeTruthy();
		expect(view.getByRole("button", { name: "纹理" })).toBeTruthy();
		expect(view.getByRole("button", { name: "鼠标指针" })).toBeTruthy();
		// 选项列表收在舞台里，默认不占版面。
		expect(view.queryByTitle("textureGridHint")).toBeNull();
	}, RENDER_TIMEOUT);

	it("点「无」把纹理选择交回模型", async () => {
		const setTexture = vi.fn();
		const view = render(<AppearanceSettingsView model={model({ actions: { setTexture } })} />);

		await userEvent.click(view.getByRole("button", { name: "纹理" }));
		// 装饰件那组里也有一个「无」，打开纹理的舞台后只会有纹理那几个卡片。
		await userEvent.click(view.getByTitle("textureNoneHint"));

		expect(setTexture).toHaveBeenCalledWith("none");
		// 选完舞台不关，方便接着比；点右上角关闭键才离开。
		await userEvent.click(
			within(view.getByRole("dialog", { name: "纹理" })).getByRole("button", { name: "关闭主题" }),
		);
		expect(view.queryByRole("dialog")).toBeNull();
	}, RENDER_TIMEOUT);

	it("点开装饰件舞台选另一款，选完舞台不关，Esc 可关", async () => {
		const setOrnament = vi.fn();
		const view = render(
			<AppearanceSettingsView
				model={model({
					actions: { setOrnament },
					ornamentOptions: [
						{ active: true, hint: "ornamentNoneHint", id: "none", label: "无" },
						{ active: false, hint: "ornamentMaomaoHint", id: "maomao", label: "MaoMao" },
					],
				})}
			/>,
		);

		await userEvent.click(view.getByRole("button", { name: "装饰件" }));
		await userEvent.click(within(view.getByRole("dialog", { name: "装饰件" })).getByTitle("ornamentMaomaoHint"));

		expect(setOrnament).toHaveBeenCalledWith("maomao");
		expect(view.getByRole("dialog", { name: "装饰件" })).toBeTruthy();
		await userEvent.keyboard("{Escape}");
		expect(view.queryByRole("dialog")).toBeNull();
	}, RENDER_TIMEOUT);

	it("当前铺着的那档带选中态，另一档没有", async () => {
		const view = render(<AppearanceSettingsView model={model()} />);

		await userEvent.click(view.getByRole("button", { name: "纹理" }));
		const grid = view.getByTitle("textureGridHint");
		const none = view.getByTitle("textureNoneHint");

		expect(grid.getAttribute("aria-pressed")).toBe("true");
		expect(none.getAttribute("aria-pressed")).toBe("false");
		expect(none.parentElement?.hasAttribute("data-stage-backdrop")).toBe(true);
	}, RENDER_TIMEOUT);

	it("鼠标指针排在纹理下方，选「白鼬」把样式交回模型", async () => {
		const setCursor = vi.fn();
		const view = render(<AppearanceSettingsView model={model({ actions: { setCursor } })} />);

		const cursorRow = view.container.querySelector('[data-setting-section-id="appearance-cursor"]') as HTMLElement;
		expect(cursorRow).not.toBeNull();
		// 入口在纹理之后：用户从「新会话页装饰」这一块往下就能找到。
		const textureRow = view.container.querySelector('[data-setting-section-id="appearance-texture"]') as HTMLElement;
		expect(textureRow.compareDocumentPosition(cursorRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

		await userEvent.click(within(cursorRow).getByRole("button", { name: "鼠标指针" }));
		// popover 走 portal，选项不在行内；按标题找卡片。
		await userEvent.click(view.getByTitle("cursorStoatHint"));

		expect(setCursor).toHaveBeenCalledWith("stoat");
	}, RENDER_TIMEOUT);

	it("下载按钮预览排在新会话页装饰下方", () => {
		const view = render(<AppearanceSettingsView model={model()} />);
		const decor = view.container.querySelector(
			'[data-setting-section-highlight-target="appearance-ornament"]',
		) as HTMLElement;
		const download = view.container.querySelector(
			'[data-setting-section-highlight-target="appearance-download-button"]',
		) as HTMLElement;
		expect(decor).not.toBeNull();
		expect(download).not.toBeNull();
		expect(decor.compareDocumentPosition(download) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	}, RENDER_TIMEOUT);

	it("切换外观模式时不会重新渲染无关的装饰预览", async () => {
		const initial = model({
			ornamentId: "mario",
			ornamentOptions: [{ active: true, hint: "marioHint", id: "mario", label: "马里奥" }],
			chatBackgroundId: "none",
		chatBackgroundOptions: [{ active: true, hint: "chatBackgroundNoneHint", id: "none", label: "无" }],
		});
		renderMarioPreview.mockClear();
		const view = render(<AppearanceSettingsView model={initial} />);

		await userEvent.click(view.getByRole("button", { name: "装饰件" }));
		expect(renderMarioPreview).toHaveBeenCalledTimes(1);

		view.rerender(<AppearanceSettingsView model={{ ...initial, mode: "light" }} />);

		expect(renderMarioPreview).toHaveBeenCalledTimes(1);
	}, RENDER_TIMEOUT);
});

describe("AppearanceSettingsView 的界面主题卡片", () => {
	const RENDER_TIMEOUT = 20_000;

	it("用主题调色板画预览，未安装的主题显示锁图标而不是任何截图", () => {
		const view = render(
			<AppearanceSettingsView
				model={model({
					showUiTheme: true,
					uiThemes: [
						{
							active: true,
							disabled: false,
							hint: "uiThemeDefaultHint",
							id: "default",
							label: "默认主题",
							palette: {
								background: "rgb(1, 2, 3)",
								foreground: "rgb(9, 9, 9)",
								card: "rgb(4, 5, 6)",
								mutedForeground: "rgb(120, 120, 120)",
								border: "rgb(70, 70, 70)",
								primary: "rgb(10, 20, 30)",
								accent: "rgb(40, 50, 60)",
									ring: "rgb(80, 90, 100)",
								},
								unavailable: false,
						},
						{
							active: false,
							disabled: true,
							hint: "uiThemeUnavailable",
							id: "xianxia",
							label: "仙侠主题",
							unavailable: true,
						},
					],
				})}
			/>,
		);

		const defaultCard = view.getByRole("button", { name: /默认主题/ });
		// 预览是一块用主题色染过的迷你窗口，不是图片。
		expect(defaultCard.querySelector("img")).toBeNull();
		expect(defaultCard.querySelector('[style*="background-color"]')).not.toBeNull();

		const unavailableCard = view.getByRole("button", { name: /仙侠主题/ });
		expect(unavailableCard.querySelector("img")).toBeNull();
		expect(unavailableCard.querySelector('[class*="mdi--lock"]')).not.toBeNull();
	}, RENDER_TIMEOUT);
});

describe("AppearanceSettingsView 的字体区域", () => {
	it("字体只占一行，选定后界面与代码一起换", async () => {
		const setFont = vi.fn();
		const view = render(<AppearanceSettingsView model={model({ actions: { setFont } })} />);

		const global = view.container.querySelector('[data-font-role="global"]') as HTMLElement;
		expect(global).not.toBeNull();
		// 字体与语言 / 外观模式 / 界面大小 / 应用图标同处一张圆角卡片，且是最后一行（不再自带标题与说明）。
		const card = global.closest("[data-setting-section-highlight-target]");
		expect(card?.getAttribute("data-setting-section-highlight-target")).toBe("appearance-language");
		expect(card?.querySelector('[data-setting-section-id="appearance-app-icon"]')).not.toBeNull();
		expect(view.queryByRole("heading", { name: "字体" })).toBeNull();
		// 旧的「界面 / 代码 / 消息正文」三行都不该再出现。
		for (const role of ["ui", "code", "content"]) {
			expect(view.container.querySelector(`[data-font-role="${role}"]`)).toBeNull();
		}

		expect((within(global).getByRole("combobox") as HTMLSelectElement).value).toBe("system");
		await userEvent.selectOptions(within(global).getByRole("combobox"), "serif");
		expect(setFont).toHaveBeenCalledWith("serif");
	}, 20_000);
});

describe("默认会话布局", () => {
	it("选独立模式后成为默认并写入设置", async () => {
		const { createStore, Provider } = await import("jotai");
		const { defaultSessionLayoutAtom } = await import("@shared/store/standalone-activity-atoms");
		const store = createStore();
		const view = render(
			<Provider store={store}>
				<AppearanceSettingsView model={model()} />
			</Provider>,
		);
		const select = view.container.querySelector(
			'select[aria-label="section_appearance-session-layout"]',
		) as HTMLSelectElement;
		expect(select).not.toBeNull();
		expect(select.value).toBe("split");
		await userEvent.selectOptions(select, "standalone");
		expect(store.get(defaultSessionLayoutAtom)).toBe("standalone");
	}, 20_000);
});


