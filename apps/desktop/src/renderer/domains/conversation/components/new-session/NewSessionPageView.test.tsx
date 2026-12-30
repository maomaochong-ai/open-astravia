// @vitest-environment jsdom
/**
 * 新会话页的背景只由「设置 - 外观 - 纹理」决定：聊天背景是对话页的墙纸，
 * 两档同时选上时不能在这里叠成两层。
 */
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@astravia-org/theme-ui/chat/NewSessionPageLayoutView", () => ({
	// 只关心背景槽：其余槽位在这里无关，不渲染也就不会拉起整棵输入栏。
	NewSessionPageLayoutView: ({ background }: { background?: ReactNode }) => (
		<div data-testid="background-slot">{background}</div>
	),
}));

vi.mock("@astravia-org/theme-sdk", () => ({
	useThemeComponent: () => () => null,
}));

vi.mock("motion/react", () => ({
	motion: { div: () => null },
	useReducedMotion: () => false,
}));

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("@domains/activity-panel/components/ActivityPanel", () => ({
	CurrentScenarioActivityPanel: () => null,
}));

vi.mock("@shared/workspace/active-session-runtime", () => ({
	useActiveSessionRuntimeIds: () => [],
}));

vi.mock("@shared/workspace/activity-workspace", () => ({
	createActivityWorkspace: () => ({}),
}));

vi.mock("@shared/sponsors/SponsorWelcomeToast", () => ({
	SponsorWelcomeToast: () => null,
}));

vi.mock("../input-bar/DefaultInputBarConnector", () => ({
	DefaultInputBarConnector: () => null,
}));

vi.mock("../../connectors/team/TeamComposerConnector", () => ({
	TeamComposerConnector: () => null,
}));

vi.mock("./NewSessionHero", () => ({
	NewSessionHero: () => null,
}));

vi.mock("./NewSessionOptionsRow", () => ({
	NewSessionOptionsRow: () => null,
}));

vi.mock("./project-selector/NewSessionProjectSelector", () => ({
	NewSessionProjectSelector: () => null,
}));

vi.mock("./useSlotWidth", () => ({
	useSlotWidth: () => ({ ref: () => undefined, width: 900 }),
}));

// 纹理自身画什么由 NewSessionBackground.test.tsx 负责；这里只复刻「选『无』就什么都不画」。
vi.mock("./NewSessionBackground", () => ({
	NewSessionBackground: () =>
		window.localStorage.getItem("astravia-new-session-texture") === "none" ? null : (
			<div data-testid="texture-layer" />
		),
}));

const TEXTURE_KEY = "astravia-new-session-texture";
const CHAT_BACKGROUND_KEY = "astravia-chat-background";

/** atom 的初值在模块加载时就读走了 localStorage，所以每次都要先写值再重新 import。 */
async function renderPage() {
	vi.resetModules();
	const { NewSessionPageView } = await import("./NewSessionPageView");
	const { container } = render(
		<NewSessionPageView
			activityPanelCwd={null}
			avatarAutoplay={false}
			commandPanelExpanded={false}
			commandPanelShift={false}
			cwd="/tmp/project"
			greetingTitle="你好"
			heroIdentity={null}
			isShort={false}
			mounted
			onAbort={async () => undefined}
			onCommandPanelExpandedChange={() => undefined}
			onSelectPendingProject={() => undefined}
			onSelectProject={() => undefined}
			onSend={async () => undefined}
			onStartGoal={async () => null}
			preparingProject={false}
			projectOptions={[]}
			projectSelection={null}
			projectTakenNames={[]}
			targetKey={null}
			onSelectTarget={() => undefined}
			teamComposer={{ model: null, actions: null }}
			contextBlock={{ contexts: [], renderContext: () => null }}
			subtitle="hello"
		/>,
	);
	const slot = container.querySelector('[data-testid="background-slot"]');
	if (!slot) throw new Error("布局没有拿到背景槽");
	return slot;
}

beforeEach(() => {
	window.localStorage.clear();
});

afterEach(() => {
	vi.resetModules();
});

describe("新会话页背景", () => {
	it("聊天背景与纹理同时选上时，只铺纹理那一层", async () => {
		window.localStorage.setItem(CHAT_BACKGROUND_KEY, "doodle");
		window.localStorage.setItem(TEXTURE_KEY, "aurora");

		const slot = await renderPage();

		expect(slot.children).toHaveLength(1);
		expect(slot.firstElementChild?.getAttribute("data-testid")).toBe("texture-layer");
	}, 20_000);

	it("纹理选「无」时背景槽整块空着，不会退回去铺聊天背景", async () => {
		window.localStorage.setItem(CHAT_BACKGROUND_KEY, "aurora");
		window.localStorage.setItem(TEXTURE_KEY, "none");

		const slot = await renderPage();

		expect(slot.children).toHaveLength(0);
	}, 20_000);
});
