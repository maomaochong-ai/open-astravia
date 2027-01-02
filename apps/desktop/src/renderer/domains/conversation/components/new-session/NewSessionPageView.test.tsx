// @vitest-environment jsdom
/**
 * 新会话页的背景只由「设置 - 外观 - 纹理」决定：聊天背景是对话页的墙纸，
 * 两档同时选上时不能在这里叠成两层。
 */
import { cleanup, render } from "@testing-library/react";
import type { NewSessionTargetKey } from "./target";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@astravia-org/theme-ui/chat/NewSessionPageLayoutView", () => ({
	// 这里只验证外层布局：背景槽用于纹理用例，dropZone 用于独立模式顶栏让位。
	NewSessionPageLayoutView: ({
		background,
		dropZone,
		inputBar,
	}: {
		background?: ReactNode;
		dropZone?: (children: ReactNode) => ReactNode;
		inputBar?: ReactNode;
	}) => (
		<>
			<div data-testid="background-slot">{background}</div>
			{dropZone?.(<div data-testid="layout-children">{inputBar}</div>)}
		</>
	),
}));

vi.mock("@astravia-org/theme-sdk", () => ({
	useThemeComponent: () => () => null,
}));

vi.mock("motion/react", () => ({
	motion: { div: ({ children }: { children?: ReactNode }) => <div>{children}</div> },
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
	DefaultInputBarConnector: (props: {
		cardDecor?: (props: { readonly topConnected: boolean }) => ReactNode;
	}) => {
		const CardDecor = props.cardDecor;
		return <div data-testid="default-connector">{CardDecor ? <CardDecor topConnected={false} /> : null}</div>;
	},
}));

vi.mock("../../connectors/team/TeamComposerConnector", () => ({
	TeamComposerConnector: (props: {
		cardDecor?: (props: { readonly topConnected: boolean }) => ReactNode;
	}) => {
		const CardDecor = props.cardDecor;
		return <div data-testid="team-connector">{CardDecor ? <CardDecor topConnected={false} /> : null}</div>;
	},
}));

vi.mock("./ornament/WinterComposerDecor", () => ({
	WinterComposerDecor: (props: { readonly topConnected: boolean; readonly showSnow?: boolean }) => (
		<div data-testid="winter-decor" data-show-snow={String(props.showSnow ?? true)} />
	),
	ConversationWinterComposerDecor: () => <div data-testid="conversation-winter-decor" />,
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
async function renderPage(
	overrides: {
		covered?: boolean;
		docked?: boolean;
		wrapInputBar?: (inputBar: ReactNode) => ReactNode;
		targetKey?: NewSessionTargetKey | null;
		hasTeamComposer?: boolean;
	} = {},
) {
	cleanup();
	vi.resetModules();
	const { NewSessionPageView } = await import("./NewSessionPageView");
	const { container } = render(
		<NewSessionPageView
			covered={overrides.covered}
			docked={overrides.docked}
			wrapInputBar={overrides.wrapInputBar}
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
			targetKey={overrides.targetKey ?? null}
			onSelectTarget={() => undefined}
			teamComposer={
				overrides.hasTeamComposer
					? { model: {} as never, actions: {} as never }
					: { model: null, actions: null }
			}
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

describe("新会话页独立模式布局", () => {
	it("沉浸式顶栏下为独立模式舞台留出层级，主列内容不被页头遮挡", async () => {
		await renderPage();
		const column = document.querySelector<HTMLElement>("[data-new-session-column]");
		expect(column).not.toBeNull();
		expect(column?.className).toContain("[[data-header-overlay=true]_&]:-mt-11");
		expect(column?.className).toContain("[[data-header-overlay=true]_&]:pt-11");
		const row = column?.parentElement;
		expect(row?.className).toContain("[[data-header-overlay=true]_&]:pt-11");
		expect(column?.querySelector('[data-testid="layout-children"]')).not.toBeNull();
	}, 60_000);

	it("标签要了对话时只把输入框浮在独立模式舞台上", async () => {
		await renderPage({
			covered: true,
			docked: true,
			wrapInputBar: (inputBar) => <div data-testid="chat-dock">{inputBar}</div>,
		});
		const column = document.querySelector<HTMLElement>("[data-new-session-column]");
		expect(column?.className).toContain("z-20");
		expect(column?.className).not.toContain("invisible");
		expect(column?.getAttribute("inert")).toBeNull();
		expect(column?.querySelector('[data-testid="chat-dock"]')).not.toBeNull();
		expect(document.querySelector('[data-testid="background-slot"]')?.children).toHaveLength(0);
	}, 60_000);

	it("新会话页的普通输入框与团队输入框仍保留完整冬季装饰（积雪与两角冰霜）", async () => {
		await renderPage();
		expect(
			document
				.querySelector('[data-testid="default-connector"] [data-testid="winter-decor"]')
				?.getAttribute("data-show-snow"),
		).toBe("true");
		expect(
			document.querySelector(
				'[data-testid="default-connector"] [data-testid="conversation-winter-decor"]',
			),
		).toBeNull();

		await renderPage({ targetKey: "team:team-1" as NewSessionTargetKey, hasTeamComposer: true });
		expect(
			document
				.querySelector('[data-testid="team-connector"] [data-testid="winter-decor"]')
				?.getAttribute("data-show-snow"),
		).toBe("true");
		expect(
			document.querySelector('[data-testid="team-connector"] [data-testid="conversation-winter-decor"]'),
		).toBeNull();
	}, 60_000);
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
	}, 60_000);

	it("纹理选「无」时背景槽整块空着，不会退回去铺聊天背景", async () => {
		window.localStorage.setItem(CHAT_BACKGROUND_KEY, "aurora");
		window.localStorage.setItem(TEXTURE_KEY, "none");

		const slot = await renderPage();

		expect(slot.children).toHaveLength(0);
	}, 60_000);
});
