// @vitest-environment jsdom
import {
	activeSessionAtom,
	chatMessagesAtom,
	pendingQuestionsAtom,
	pendingSessionSendAtom,
	pluginActivityTabsAtom,
	retryProgressAtom,
} from "@shared/store/atoms";
import type { ActiveSession, ChatConversationItem, RegisteredActivityTab } from "@shared/store/atoms";
import { setChatDockVisibleAtom } from "@shared/store/chat-dock-atoms";
import { pendingInteractionPathsAtom } from "@shared/store/pending-interactions-atoms";
import {
	selectStandaloneActivityTabAtom,
	standaloneActivityByScopeAtom,
	standaloneActivityHostAtom,
} from "@shared/store/standalone-activity-atoms";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createStore, Provider } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => {
	const t = (key: string) => key;
	return { useTranslation: () => ({ t }), initReactI18next: { type: "3rdParty", init: () => undefined } };
});

import { ChatDock } from "./ChatDock";

const CANVAS = "plugin:design:canvas" as const;
const BOARD = "plugin:design:board" as const;

function setup() {
	const store = createStore();
	store.set(
		pluginActivityTabsAtom,
		["canvas", "board"].map(
			(tabId) => ({ pluginId: "design", tabId, conversationDock: tabId === "board" ? { defaultMode: "expanded" } : {} }) as unknown as RegisteredActivityTab,
		),
	);
	store.set(standaloneActivityHostAtom, {
		scope: "session-a",
		workspaceId: "/work",
		tabs: [
			{ key: "file", label: "Files" },
			{ key: CANVAS, label: "Canvas" },
			{ key: BOARD, label: "Board" },
		],
		offBar: [],
	});
	store.set(
		standaloneActivityByScopeAtom,
		new Map([["session-a", { enabled: true, keys: ["file" as const, CANVAS, BOARD], active: null }]]),
	);
	store.set(activeSessionAtom, { runtimeId: "r1", sessionPath: "/s/a.jsonl", cwd: "/work" } as unknown as ActiveSession);
	render(
		<Provider store={store}>
			<ChatDock feed={<p>messages</p>} composer={<textarea aria-label="draft" />} />
		</Provider>,
	);
	const show = (key: "file" | typeof CANVAS | typeof BOARD | null) => act(() => store.set(selectStandaloneActivityTabAtom, key));
	return { store, show, user: userEvent.setup() };
}

const feedInert = () => screen.getByText("messages").parentElement?.hasAttribute("inert");
const composerHidden = () => screen.getByLabelText("draft").parentElement?.classList.contains("hidden");

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe("ChatDock", () => {
	it("stays away from panels that did not ask for the conversation", () => {
		const { show } = setup();
		show("file");
		expect(screen.queryByRole("button")).toBeNull();
		show(CANVAS);
		expect(screen.getByTitle("chatDock.expand")).toBeTruthy();
		show("file");
		expect(screen.queryByRole("button")).toBeNull();
	});

	it("keeps the same input and draft when moving between the chat and a panel", async () => {
		const { show, user } = setup();
		const input = screen.getByLabelText("draft") as HTMLTextAreaElement;
		expect(screen.queryByRole("button")).toBeNull();
		expect(feedInert()).toBe(false);
		await user.type(input, "half a thought");

		show(CANVAS);
		expect(screen.getByLabelText("draft")).toBe(input);
		expect(input.value).toBe("half a thought");
		expect(composerHidden()).toBe(false);
		expect(feedInert()).toBe(true);

		show(null);
		expect(screen.getByLabelText("draft")).toBe(input);
		expect(feedInert()).toBe(false);
	});

	it("shows and hides the conversation over the panel", async () => {
		const { show, user } = setup();
		show(CANVAS);
		await user.click(screen.getByTitle("chatDock.expand"));
		expect(feedInert()).toBe(false);
		await user.click(screen.getByTitle("chatDock.collapse"));
		expect(feedInert()).toBe(true);
	});

	it("remembers being minimized per panel, but comes back when the agent needs an answer", async () => {
		const { store, show, user } = setup();
		show(CANVAS);
		await user.click(screen.getByRole("button", { name: "chatDock.minimize" }));
		expect(composerHidden()).toBe(true);
		show(BOARD);
		expect(composerHidden()).toBe(false);
		show(CANVAS);
		expect(composerHidden()).toBe(true);

		act(() => store.set(pendingInteractionPathsAtom, new Map([["/s/a.jsonl", 1]])));
		expect(composerHidden()).toBe(false);
		act(() => store.set(pendingInteractionPathsAtom, new Map()));
		expect(composerHidden()).toBe(true);
		await user.click(screen.getByTitle("chatDock.restore"));
		expect(composerHidden()).toBe(false);
	});

	it("goes away while the panel hides it, except when the agent needs an answer", () => {
		const { store, show } = setup();
		show(CANVAS);
		act(() => store.set(setChatDockVisibleAtom, CANVAS, false));
		expect(screen.queryByRole("button")).toBeNull();
		show(BOARD);
		expect(screen.getByTitle("chatDock.collapse")).toBeTruthy();
		show(CANVAS);

		act(() => store.set(pendingInteractionPathsAtom, new Map([["/s/a.jsonl", 1]])));
		expect(screen.getByTitle("chatDock.expand")).toBeTruthy();
		act(() => store.set(pendingInteractionPathsAtom, new Map()));
		expect(screen.queryByRole("button")).toBeNull();

		act(() => store.set(setChatDockVisibleAtom, CANVAS, true));
		expect(screen.getByTitle("chatDock.expand")).toBeTruthy();
	});

	it("says what the agent is doing while it works", () => {
		const { store, show } = setup();
		show(CANVAS);
		expect(screen.getByTitle("chatDock.expand").textContent).toBe("chatDock.title");
		const reply = (blocks: unknown[]) =>
			act(() =>
				store.set(chatMessagesAtom, [{ kind: "agent", id: "a1", blocks } as unknown as ChatConversationItem]),
			);
		act(() => store.set(pendingSessionSendAtom, { messageId: "m", interactionId: "i" }));
		expect(screen.getByTitle("chatDock.expand").textContent).toBe("messageList.progressGroup.thinking");
		const tool = {
			type: "tool_call",
			toolCallId: "c1",
			toolName: "edit",
			args: { description: "Tighten button spacing" },
			status: "pending",
		};
		reply([tool]);
		expect(screen.getByTitle("chatDock.expand").textContent).toBe("Tighten button spacing");
		reply([{ ...tool, status: "success" }, { type: "text", text: "Done" }]);
		expect(screen.getByTitle("chatDock.expand").textContent).toBe("chatDock.replying");
	});

	it("puts what the user has to deal with ahead of what the agent is doing", () => {
		const { store, show } = setup();
		show(CANVAS);
		const capsule = () => screen.getByTitle("chatDock.expand").textContent;
		act(() => store.set(pendingSessionSendAtom, { messageId: "m", interactionId: "i" }));
		act(() => store.set(retryProgressAtom, { attempt: 2, maxAttempts: 5, errorMessage: "overloaded" }));
		expect(capsule()).toBe("chatDock.retrying 2/5");
		// 子代理的请求不在这个 runtimeId 下，只知道会话在等人。
		act(() => store.set(pendingInteractionPathsAtom, new Map([["/s/a.jsonl", 1]])));
		expect(capsule()).toBe("chatDock.waiting");
		act(() => store.set(pendingQuestionsAtom, { r1: {} } as never));
		expect(capsule()).toBe("chatDock.question");
	});

	it("tells when the last reply failed", () => {
		const { store, show } = setup();
		show(CANVAS);
		act(() =>
			store.set(chatMessagesAtom, [
				{ kind: "agent", id: "a1", blocks: [{ type: "error", id: "e", text: "boom" }] } as unknown as ChatConversationItem,
			]),
		);
		expect(screen.getByTitle("chatDock.expand").textContent).toBe("chatDock.failed");
	});

	it("opens the way the panel declared until the user chooses otherwise", async () => {
		const { show, user } = setup();
		show(BOARD);
		expect(feedInert()).toBe(false);
		await user.click(screen.getByTitle("chatDock.collapse"));
		show(CANVAS);
		show(BOARD);
		expect(feedInert()).toBe(true);
	});
});
