// @vitest-environment jsdom
/**
 * 新会话页底衬按「设置 - 外观 - 纹理」的选择决定画哪一档：
 * 未选过、或存了脏值时铺默认的「涂鸦」（与对话页默认聊天背景同一层纹路），
 * 选「网格」「流光」「涟漪」时各画各的，选「无」时整块背景什么都不画。
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@astravia-org/theme-ui/chat/NewSessionBackground", () => ({
	NewSessionBackground: () => <div data-testid="grid" />,
	// 涂鸦背景复用主题包里的遮罩常量，这里一并给出，否则 import 会直接报缺导出。
	NEW_SESSION_TEXTURE_MASK: { maskImage: "none" },
}));

vi.mock("@shared/components/aurora/AuroraTexture", () => ({
	AuroraTexture: () => <div data-testid="aurora" />,
}));

vi.mock("@shared/components/chat-doodle/DoodleTexture", () => ({
	DoodleTexture: () => <div data-testid="doodle" />,
}));

vi.mock("@shared/components/ripple/RippleTexture", () => ({
	RippleTexture: () => <div data-testid="ripple" />,
}));

const STORAGE_KEY = "astravia-new-session-texture";

/** atom 的初值在模块加载时就从 localStorage 读走了，所以每次都要先写值再重新 import。 */
async function renderBackground(stored: string | null) {
	if (stored === null) window.localStorage.removeItem(STORAGE_KEY);
	else window.localStorage.setItem(STORAGE_KEY, stored);
	vi.resetModules();
	const { NewSessionBackground } = await import("./NewSessionBackground");
	return render(<NewSessionBackground layer="column" />);
}

beforeEach(() => {
	window.localStorage.clear();
});

afterEach(() => {
	vi.resetModules();
});

describe("NewSessionBackground", () => {
	// 这条要重新 import 整棵背景树（含涂鸦与主题包），首轮转换比其余用例重：
	// 给显式余量，避免把「首次加载慢」当成断言失败。
	it("未选过时铺默认的涂鸦", { timeout: 20_000 }, async () => {
		await renderBackground(null);

		expect(screen.getByTestId("doodle")).toBeTruthy();
		expect(screen.queryByTestId("grid")).toBeNull();
	});

	it("选「无」时整块背景一个节点都不留", async () => {
		const { container } = await renderBackground("none");

		expect(screen.queryByTestId("grid")).toBeNull();
		expect(container.firstChild).toBeNull();
	});

	it("选「网格」时画网格", async () => {
		await renderBackground("grid");

		expect(screen.getByTestId("grid")).toBeTruthy();
	});

	it("选「流光」时画流光那条光带", async () => {
		await renderBackground("aurora");

		expect(screen.getByTestId("aurora")).toBeTruthy();
		expect(screen.queryByTestId("grid")).toBeNull();
	});

	it("选「涟漪」时画那层同心圆环", async () => {
		await renderBackground("ripple");

		expect(screen.getByTestId("ripple")).toBeTruthy();
		expect(screen.queryByTestId("grid")).toBeNull();
	});

	it("存了未知纹理时回落到默认的涂鸦", async () => {
		await renderBackground("not-a-texture");

		expect(screen.getByTestId("doodle")).toBeTruthy();
	});

	it("在设置页改选「无」：底衬当场清空，重开应用后仍是「无」", async () => {
		vi.resetModules();
		const [{ NewSessionBackground }, { useNewSessionTexture }] = await Promise.all([
			import("./NewSessionBackground"),
			import("@shared/hooks/useNewSessionTexture"),
		]);
		// 设置页那张纹理卡片做的就是这件事：把选中的 id 交给 useNewSessionTexture。
		function TexturePicker(): JSX.Element {
			const { setTexture } = useNewSessionTexture();
			return (
				<button type="button" onClick={() => setTexture("none")}>
					无
				</button>
			);
		}
		render(
			<>
				<TexturePicker />
				<NewSessionBackground layer="column" />
			</>,
		);
		expect(screen.getByTestId("doodle")).toBeTruthy();

		await userEvent.click(screen.getByRole("button", { name: "无" }));

		expect(screen.queryByTestId("grid")).toBeNull();
		expect(window.localStorage.getItem(STORAGE_KEY)).toBe("none");
	});

	it.each([
		["cover", "page"],
		["tile", "column"],
	] as const)("插件背景 %s 只画在 %s 层", async (fit, expected) => {
		window.localStorage.setItem(STORAGE_KEY, "winter/eve");
		vi.resetModules();
		const [{ NewSessionBackground }, { pluginDecorAtom }, { createStore, Provider }] = await Promise.all([
			import("./NewSessionBackground"),
			import("@shared/store/atoms"),
			import("jotai"),
		]);
		const store = createStore();
		store.set(pluginDecorAtom, {
			backgrounds: [
				{
					id: "winter/eve",
					label: "平安夜",
					pluginName: "冬季",
					surfaces: ["new-session"],
					fit,
					opacity: 1,
					image: { light: "light.png", dark: "dark.png" },
				},
			],
			ornaments: [],
			appIcons: [],
		});
		render(
			<Provider store={store}>
				<div data-testid="page">
					<NewSessionBackground layer="page" />
				</div>
				<div data-testid="column">
					<NewSessionBackground layer="column" />
				</div>
			</Provider>,
		);

		for (const layer of ["page", "column"]) {
			const drawn = screen.getByTestId(layer).querySelector("[data-plugin-background]");
			expect(drawn !== null).toBe(layer === expected);
		}
	});
});
