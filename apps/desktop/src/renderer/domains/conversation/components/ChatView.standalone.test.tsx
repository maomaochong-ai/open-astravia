// @vitest-environment jsdom
import {
	activityPanelOpenAtom,
	pageHeaderLeftSlotAtom,
	pageHeaderRightSlotAtom,
	pageHeaderTitleHiddenAtom,
} from "@shared/store/atoms";
import {
	standaloneActivityActiveAtom,
	standaloneActivityByScopeAtom,
	standaloneActivityHostAtom,
	standaloneModeAtom,
} from "@shared/store/standalone-activity-atoms";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createStore, Provider, useAtomValue } from "jotai";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("../hooks/useChatViewModel", () => ({
	useChatViewModel: () => ({
		actions: { finishExport: vi.fn(), openExport: vi.fn(), togglePanel: vi.fn() },
		model: {
			cwd: "/work",
			sessionId: "session-a",
			standaloneScope: "session-a",
			exporting: false,
			exportTitle: "My session",
			header: { exportDisabled: false, exporting: false, exportTitle: "export", panelOpen: false, panelTitle: "panel" },
			isStreaming: false,
			workSurface: null,
		},
	}),
}));
vi.mock("../hooks/useWindowPinAction", () => ({ useWindowPinAction: () => ({ pinned: false, toggle: vi.fn() }) }));
vi.mock("@domains/bottom-panel/hooks/useOpenTerminal", () => ({
	useOpenTerminal: () => ({ available: true, focused: false, open: vi.fn() }),
}));
vi.mock("@domains/bottom-panel/hooks/useBottomPanelToggle", () => ({
	useBottomPanelToggle: () => ({ open: false, toggle: vi.fn() }),
}));
vi.mock("@domains/header-actions/ConversationHeaderActions", () => ({
	ConversationHeaderActions: ({ pinned }: { builtins: unknown; pinned: ReactNode }) => <div>{pinned}</div>,
}));
vi.mock("./BackgroundTasksBadge", () => ({ BackgroundTasksBadge: () => null }));
vi.mock("./SandboxGrantsBadge", () => ({ SandboxGrantsBadge: () => null }));
vi.mock("./SessionHeaderCrumb", () => ({
	SessionHeaderCrumb: ({ inTab }: { inTab?: boolean }) => <span>{inTab ? "crumb in tab" : "crumb"}</span>,
}));
vi.mock("./chat-view/ChatHeaderNewSessionButton", () => ({ ChatHeaderNewSessionButton: () => null }));
vi.mock("./chat-view/DefaultChatView", () => ({
	ChatComposer: () => null,
	DefaultChatView: () => null,
}));
vi.mock("../session-conversation/SessionConversation", () => ({ SessionConversation: () => null }));
vi.mock("./input-bar/DefaultInputBarConnector", () => ({ DefaultInputBarConnector: () => null }));
vi.mock("@shared/app-shell/page-header", () => ({ usePageHeaderImmersive: () => undefined }));
vi.mock("@shared/workspace/active-session-runtime", () => ({ useActiveSessionRuntimeIds: () => [] }));
vi.mock("../hooks/useBoundAgentParticipants", () => ({ useBoundAgentParticipants: () => [] }));
vi.mock("@domains/message/hooks/useNotificationHeaderAction", () => ({
	useNotificationHeaderAction: () => undefined,
}));

import { ChatView } from "./ChatView";

function Header(): JSX.Element {
	return (
		<header>
			{useAtomValue(pageHeaderLeftSlotAtom)}
			{useAtomValue(pageHeaderRightSlotAtom)}
		</header>
	);
}

function setup() {
	const store = createStore();
	store.set(standaloneActivityHostAtom, {
		scope: "session-a",
		workspaceId: "/work",
		tabs: [{ key: "file", label: "Files" }],
		offBar: [],
	});
	store.set(
		standaloneActivityByScopeAtom,
		new Map([["session-a", { enabled: true, keys: ["file" as const], active: "file" as const }]]),
	);
	const noop = async (): Promise<void> => undefined;
	render(
		<Provider store={store}>
			<Header />
			<ChatView onSend={noop} onAbort={noop} onSendQueued={noop} />
		</Provider>,
	);
	return { store, user: userEvent.setup() };
}

afterEach(cleanup);

describe("ChatView header in standalone mode", () => {
	it("renders the session as the first tab and hides the plain title", () => {
		const { store } = setup();
		const sessionTab = screen.getByRole("tab", { name: "standalone.session" });
		expect(sessionTab.title).toBe("My session");
		// 会话标签里的面包屑用 inTab，不再可点击跳去项目页。
		expect(sessionTab.parentElement?.textContent).toContain("crumb in tab");
		expect(screen.getAllByRole("tab")).toHaveLength(2);
		expect(store.get(pageHeaderTitleHiddenAtom)).toBe(true);
	});

	it("replaces the panel button with a menu that returns to the split layout", async () => {
		const { store, user } = setup();
		expect(screen.queryByRole("button", { name: "panel" })).toBeNull();
		await user.click(screen.getByRole("button", { name: "standalone.menu" }));
		await user.click(await screen.findByRole("menuitem", { name: "standalone.exit" }));
		expect(store.get(standaloneModeAtom)).toBe(false);
		expect(store.get(activityPanelOpenAtom)).toBe(true);
		expect(store.get(standaloneActivityActiveAtom)).toBeNull();
	});

	it("closes every panel tab and stays in standalone mode", async () => {
		const { store, user } = setup();
		await user.click(screen.getByRole("button", { name: "standalone.menu" }));
		await user.click(await screen.findByRole("menuitem", { name: "standalone.closeAll" }));
		expect(store.get(standaloneModeAtom)).toBe(true);
		expect(store.get(standaloneActivityActiveAtom)).toBeNull();
	});
});
