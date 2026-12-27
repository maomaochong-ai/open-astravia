// @vitest-environment jsdom

import { createConversationAgentMessage, createConversationUserMessage } from "@shared/conversation";
import type { ChatConversationItem } from "@shared/store/chat-atoms";
import { cleanup, render, screen, within } from "@testing-library/react";
import { createInstance } from "i18next";
import { atom } from "jotai";
import { MessageLayout } from "@astravia-org/theme-ui/chat/MessageLayoutView";
import { Message } from "@astravia-org/theme-ui/chat/MessageView";
import { I18nextProvider } from "react-i18next";
import { afterEach, describe, expect, it, vi } from "vitest";
import enChat from "@/shared/i18n/locales/en/chat.json";
import zhChat from "@/shared/i18n/locales/zh/chat.json";
import { collectReplySegments } from "../components/message-list/replySegments";
import { SessionAgentMessage } from "../session-conversation/SessionAgentMessage";
import { AgentMessageWakeHeader } from "./agent-wake-header";
import { ConversationFeedContext, createConversationFeed } from "./feed";
import { ConversationMessageScope } from "./message-scope";

vi.mock("../components/MessageCardsHost", () => ({ MessageCardsHost: () => null }));

const MINUTE = 60_000;
const usage = (input: number) => ({ input, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: input + 1 }) as never;

const question = createConversationUserMessage({ id: "u1", text: "build it", deliveryPhase: "completed" });
const started = createConversationAgentMessage({
	id: "a1",
	text: "Started the build in the background.",
	blocks: [{ type: "text", id: "a1:text", text: "Started the build in the background." }],
	timestamp: 0,
	endedAt: MINUTE,
	usages: [usage(10)],
});

function woken(wakeReasons: NonNullable<ChatConversationItem & { kind: "agent" }>["wakeReasons"]) {
	return createConversationAgentMessage({
		id: "a2",
		text: "The build passed.",
		blocks: [{ type: "text", id: "a2:text", text: "The build passed." }],
		timestamp: 13 * MINUTE,
		startedAt: 13 * MINUTE,
		endedAt: 14 * MINUTE,
		usages: [usage(20)],
		wakeReasons,
	});
}

async function renderConversation(items: readonly ChatConversationItem[], language: "zh" | "en" = "zh") {
	const i18n = createInstance();
	await i18n.init({
		resources: { zh: { chat: zhChat }, en: { chat: enChat } },
		lng: language,
		ns: ["chat"],
		defaultNS: "chat",
		initAsync: false,
	});
	const feed = createConversationFeed({
		key: "conversation",
		items: atom(items),
		predicting: atom(false),
		streaming: atom(false),
		workspace: { id: "/repo", cwd: "/repo", runtimeIds: [] },
	});
	const segments = collectReplySegments(items);
	render(
		<I18nextProvider i18n={i18n}>
			<ConversationFeedContext.Provider value={feed}>
				{items.map((message, index) => {
					if (message.kind !== "agent") return null;
					const replySegment = segments.get(message.id);
					return (
						<div key={message.id} data-testid={message.id}>
							<ConversationMessageScope
								row={{
									message,
									index,
									isTail: index === items.length - 1,
									isLastUserMessage: false,
									...(replySegment ? { replySegment } : {}),
								}}
							>
								<SessionAgentMessage />
							</ConversationMessageScope>
						</div>
					);
				})}
			</ConversationFeedContext.Provider>
		</I18nextProvider>,
	);
}

afterEach(cleanup);

describe("a reply the agent resumed after a background task ended", () => {
	it("reads as one reply that the background task woke up", async () => {
		await renderConversation([
			question,
			started,
			woken([{ kind: "background-task", command: "npm run build", outcome: "completed", exitCode: 0 }]),
		]);

		const first = within(screen.getByTestId("a1"));
		const second = within(screen.getByTestId("a2"));
		expect(first.queryByText("后台任务完成")).toBeNull();
		expect(second.getByText("后台任务完成")).toBeTruthy();
		expect(second.getByText("npm run build")).toBeTruthy();
		expect(second.getByText("12分 00秒后")).toBeTruthy();
		// One set of actions for the whole reply, at its end.
		expect(first.queryAllByRole("button")).toHaveLength(0);
		expect(second.getAllByRole("button").length).toBeGreaterThan(0);
	});

	it("says when the task failed and with which exit code", async () => {
		await renderConversation(
			[started, woken([{ kind: "background-task", command: "npm test", outcome: "failed", exitCode: 2 }])],
			"en",
		);

		const second = within(screen.getByTestId("a2"));
		expect(second.getByText("Background task failed")).toBeTruthy();
		expect(second.getByText("exit code 2")).toBeTruthy();
	});

	it("still reads as a wake-up when the reason is unknown", async () => {
		await renderConversation([started, woken(undefined)]);

		expect(within(screen.getByTestId("a2")).getByText("被唤醒，继续工作")).toBeTruthy();
	});

	it("keeps the running status on one line and lets a long command truncate instead", async () => {
		const i18n = createInstance();
		await i18n.init({ resources: { zh: { chat: zhChat } }, lng: "zh", ns: ["chat"], defaultNS: "chat", initAsync: false });
		const command = "cd /Volumes/attach1/dev/opensource/vetta-proj/openvetta && RUN=49762643951; gh run watch $RUN";
		render(
			<I18nextProvider i18n={i18n}>
				<Message.Root>
				<MessageLayout.Incoming>
					<AgentMessageWakeHeader
						message={woken([{ kind: "background-task", command, outcome: "completed", exitCode: 0 }])}
						previousEndedAt={MINUTE}
						durationAvailable={false}
						status="处理中…"
					/>
				</MessageLayout.Incoming>
				</Message.Root>
			</I18nextProvider>,
		);

		const status = screen.getByText("处理中…").closest("[data-wake-status]");
		expect(status?.className).toMatch(/\bshrink-0\b/);
		expect(status?.className).toMatch(/\bwhitespace-nowrap\b/);
		const commandText = screen.getByText(command);
		expect(commandText.className).toMatch(/\btruncate\b/);
		expect(commandText.getAttribute("title")).toBe(command);
	});

	it("adds no header to a reply to a user message", async () => {
		await renderConversation([question, started]);

		const row = screen.getByTestId("a1");
		expect(row.querySelector('[data-message-layout-part="header"]')).toBeNull();
		expect(within(row).queryByText("被唤醒，继续工作")).toBeNull();
	});
});
