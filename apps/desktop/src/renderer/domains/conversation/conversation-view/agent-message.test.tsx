// @vitest-environment jsdom

import { createConversationAgentMessage } from "@shared/conversation";
import type { ContentBlock } from "@shared/store/atoms";
import type { ChatConversationItem } from "@shared/store/chat-atoms";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { atom } from "jotai";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentMessage } from "./agent-message";
import { ConversationFeedContext, createConversationFeed } from "./feed";
import { ConversationMessageScope } from "./message-scope";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key, i18n: { language: "zh" } }),
}));
vi.mock("../components/MessageCardsHost", () => ({ MessageCardsHost: () => null }));

const reply = createConversationAgentMessage({ id: "a1", text: "answer", blocks: [] });

function Row({
	predicting = false,
	streaming = false,
	pendingLabel,
	message = reply,
	earlier = false,
	children,
}: {
	readonly predicting?: boolean;
	readonly streaming?: boolean;
	readonly pendingLabel?: string;
	readonly message?: typeof reply;
	readonly earlier?: boolean;
	readonly children: ReactNode;
}) {
	const feed = createConversationFeed({
		key: "conversation",
		items: atom<readonly ChatConversationItem[]>([message]),
		predicting: atom(predicting),
		streaming: atom(streaming),
		workspace: { id: "/repo", cwd: "/repo", runtimeIds: [] },
		...(pendingLabel ? { pendingLabel } : {}),
	});
	return (
		<ConversationFeedContext.Provider value={feed}>
			<ConversationMessageScope row={{ message, index: 0, isTail: !earlier, isLastUserMessage: false, isEarlier: earlier }}>
				{children}
			</ConversationMessageScope>
		</ConversationFeedContext.Provider>
	);
}

afterEach(cleanup);

describe("AgentMessage parts", () => {
	it("renders only the parts placed in the template", () => {
		const { rerender } = render(
			<Row>
				<AgentMessage.Root>
					<AgentMessage.Content />
					<AgentMessage.Actions>
						<AgentMessage.ActionBar>
							<AgentMessage.CopyAction />
						</AgentMessage.ActionBar>
					</AgentMessage.Actions>
				</AgentMessage.Root>
			</Row>,
		);
		expect(screen.getByText("answer")).toBeTruthy();
		expect(screen.getByRole("button", { name: "messageList.copyButton.copy" })).toBeTruthy();

		rerender(
			<Row>
				<AgentMessage.Root>
					<AgentMessage.Content />
				</AgentMessage.Root>
			</Row>,
		);
		expect(screen.getByText("answer")).toBeTruthy();
		expect(screen.queryByRole("button", { name: "messageList.copyButton.copy" })).toBeNull();
	});

	it("labels only a reply that has produced no output with the feed's pending label", () => {
		const template = (
			<AgentMessage.Root>
				<AgentMessage.StreamingIndicator />
			</AgentMessage.Root>
		);
		const waiting = createConversationAgentMessage({ id: "a1", phase: "pending", text: "", blocks: [] });
		const { rerender } = render(
			<Row streaming pendingLabel="团队正在加载" message={waiting}>
				{template}
			</Row>,
		);
		expect(screen.getByText("团队正在加载")).toBeTruthy();

		const answering = createConversationAgentMessage({ id: "a1", phase: "streaming", text: "回答", blocks: [] });
		rerender(
			<Row streaming pendingLabel="团队正在加载" message={answering}>
				{template}
			</Row>,
		);
		expect(screen.queryByText("团队正在加载")).toBeNull();
	});

	it("puts the prediction status before the hover-only timing in the standard layout", () => {
		const message = createConversationAgentMessage({
			id: "a1",
			phase: "completed",
			text: "answer",
			blocks: [{ type: "text", id: "t1", text: "answer" }],
			timestamp: 1_000,
			endedAt: 2_000,
		});
		const { container } = render(
			<Row predicting message={message}>
				<AgentMessage.Root>
					<AgentMessage.Body />
				</AgentMessage.Root>
			</Row>,
		);
		const footer = container.textContent ?? "";
		const timing = container.querySelector("[data-reply-timing]")?.textContent ?? "";
		expect(timing).not.toBe("");
		expect(footer.indexOf("messageList.assistantMessage.predicting")).toBeGreaterThan(-1);
		expect(footer.indexOf("messageList.assistantMessage.predicting")).toBeLessThan(footer.indexOf(timing));
	});

	it("shows a status avatar that acts out the current step, only while the reply runs", () => {
		const call = { type: "tool_call" as const, toolCallId: "c1", toolName: "read", args: {}, status: "pending" as const };
		const view = (phase: "streaming" | "completed") => (
			<Row
				streaming={phase === "streaming"}
				message={createConversationAgentMessage({ id: "a1", phase, text: "", blocks: [call] })}
			>
				<AgentMessage.Root>
					<AgentMessage.StreamingIndicator />
				</AgentMessage.Root>
			</Row>
		);
		const { rerender, container } = render(view("streaming"));
		expect(container.querySelector("[data-activity]")?.getAttribute("data-activity")).toBe("tool");
		rerender(view("completed"));
		expect(container.querySelector("[data-activity]")).toBeNull();
	});

	it("shows the prediction status only when the feed is predicting", () => {
		const template = (
			<AgentMessage.Root>
				<AgentMessage.Actions>
					<AgentMessage.PredictingStatus />
				</AgentMessage.Actions>
			</AgentMessage.Root>
		);
		const { rerender } = render(<Row>{template}</Row>);
		expect(screen.queryByText("messageList.assistantMessage.predicting")).toBeNull();
		rerender(<Row predicting>{template}</Row>);
		expect(screen.getByText("messageList.assistantMessage.predicting")).toBeTruthy();
	});

	it("keeps every text in place, with the steps between two texts folded into one row", () => {
		const call = (id: string, status: "success" | "pending" = "success") => ({
			type: "tool_call" as const,
			toolCallId: id,
			toolName: "read",
			args: { description: `step ${id}` },
			status,
		});
		const text = (id: string, value: string) => ({ type: "text" as const, id, text: value });
		const blocks = [text("t1", "first finding"), call("c1"), call("c2"), text("t2", "final answer")];
		const view = (phase: "streaming" | "completed" | "aborted", shown: ContentBlock[] = blocks) => (
			<Row
				streaming={phase === "streaming"}
				message={createConversationAgentMessage({ id: "a-order", phase, text: "", blocks: shown })}
			>
				<AgentMessage.Root>
					<AgentMessage.Content />
					<AgentMessage.StreamingIndicator />
					<AgentMessage.Actions>
						<AgentMessage.CopyAction />
					</AgentMessage.Actions>
				</AgentMessage.Root>
			</Row>
		);
		const { rerender, container } = render(view("streaming"));
		expect(container.textContent).toContain("first finding");

		rerender(view("completed"));
		const row = screen.getByRole("button", { name: /progressGroup.worked/ });
		const order = container.textContent ?? "";
		expect(order.indexOf("first finding")).toBeLessThan(order.indexOf("progressGroup.worked"));
		expect(order.indexOf("progressGroup.worked")).toBeLessThan(order.indexOf("final answer"));
		expect(screen.queryByText("step c1")).toBeNull();
		fireEvent.click(row);
		expect(screen.getByText("step c1")).toBeTruthy();
		expect(screen.getByText("step c2")).toBeTruthy();

		// 停在工具调用上：文字都在，说明已停止，仍能复制最后写出的那段。
		rerender(view("aborted", [...blocks, call("c3")]));
		expect(container.textContent).toContain("first finding");
		expect(container.textContent).toContain("final answer");
		expect(screen.getByText("messageList.assistantFoldTip.stopped")).toBeTruthy();
		expect(screen.getByRole("button", { name: "messageList.copyButton.copy" })).toBeTruthy();
	});

	it("folds an earlier reply down to its conclusion once the user sends another message, and opens it again", () => {
		const step = (id: string): ContentBlock => ({
			type: "tool_call",
			toolCallId: id,
			toolName: "bash",
			args: {},
			status: "success",
		});
		const build = (phase: "completed" | "aborted") =>
			createConversationAgentMessage({
				id: `earlier-${phase}`,
				phase,
				text: "",
				blocks: [
					{ type: "text", id: "t1", text: "第一段结论" },
					step("c1"),
					{ type: "text", id: "t2", text: "最后的结论" },
				],
			});
		const template = (
			<AgentMessage.Root>
				<AgentMessage.Content />
			</AgentMessage.Root>
		);
		const message = build("completed");
		const { container, rerender } = render(<Row message={message}>{template}</Row>);
		const toggle = () => container.querySelector("[data-earlier-steps]");
		expect(screen.getByText("第一段结论")).toBeTruthy();
		expect(toggle()).toBeNull();

		rerender(
			<Row message={message} earlier>
				{template}
			</Row>,
		);
		expect(screen.queryByText("第一段结论")).toBeNull();
		expect(screen.getByText("最后的结论")).toBeTruthy();

		fireEvent.click(toggle() as Element);
		expect(screen.getByText("第一段结论")).toBeTruthy();

		// 被停下的回复没有像样的结论，不收。
		rerender(
			<Row message={build("aborted")} earlier>
				{template}
			</Row>,
		);
		expect(screen.getByText("第一段结论")).toBeTruthy();
	});

	it("starts with its content, without avatar or name, and reveals time and duration in the action bar on hover", () => {
		const message = createConversationAgentMessage({
			id: "a-timing",
			phase: "completed",
			text: "answer",
			blocks: [],
			timestamp: new Date(2026, 0, 2, 15, 54, 52).getTime(),
			durationSeconds: 8,
		});
		const { container } = render(
			<Row message={message}>
				<AgentMessage.Root>
					<AgentMessage.Header />
					<AgentMessage.Actions>
						<AgentMessage.ActionBar>
							<AgentMessage.CopyAction />
							<AgentMessage.Timing />
						</AgentMessage.ActionBar>
					</AgentMessage.Actions>
				</AgentMessage.Root>
			</Row>,
		);
		expect(container.querySelector('[data-message-layout-part="header"]')).toBeNull();
		expect(screen.queryByText("Vetta")).toBeNull();
		const timing = container.querySelector("[data-reply-timing]");
		expect(timing?.textContent).toMatch(/15:54:52 · messageList\.duration\.seconds/);
		expect(timing?.className).toContain("group-hover/agent-message:opacity-100");
	});
});
