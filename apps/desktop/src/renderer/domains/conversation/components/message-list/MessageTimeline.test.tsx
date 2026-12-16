// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createConversationAgentMessage, createConversationUserMessage } from "@shared/conversation";
import { Fragment, type ReactNode, useState } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { MessageTimeline } from "./MessageTimeline";
import type { ChatConversationItem } from "./types";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({
		t: (key: string, values?: Record<string, unknown>) => {
			const labels: Record<string, string> = {
				"messageList.navigation.title": "Questions",
				"messageList.navigation.description": "Every question in this conversation.",
				"messageList.navigation.totalLabel": "Total",
				"messageList.navigation.count": `${values?.count}`,
				"messageList.navigation.currentLabel": "You're at",
				"messageList.navigation.current": `No. ${values?.turnNumber}`,
				"messageList.navigation.open": "View questions",
				"messageList.navigation.close": "Close question list",
				"messageList.navigation.searchLabel": "Search questions",
				"messageList.navigation.searchPlaceholder": "Search questions",
				"messageList.navigation.noResults": "No matching questions",
				"messageList.navigation.jumpTo": `Jump to ${values?.preview}`,
				"messageList.navigation.emptyUser": "(No text)",
			};
			return labels[key] ?? key;
		},
	}),
}));

vi.mock("@shared/shortcuts", () => ({
	useShortcutScope: () => undefined,
}));

vi.mock("react-virtuoso", () => ({
	Virtuoso: ({
		data,
		itemContent,
	}: {
		data: Array<{ id: string }>;
		itemContent: (index: number, entry: { id: string }) => ReactNode;
	}) => (
		<div>
			{data.map((entry, index) => (
				<Fragment key={entry.id}>{itemContent(index, entry)}</Fragment>
			))}
		</div>
	),
}));

beforeAll(() => {
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			unobserve() {}
			disconnect() {}
		},
	);
});

function conversation(turns: number): ChatConversationItem[] {
	return Array.from({ length: turns }).flatMap((_, index) => [
		createConversationUserMessage({ id: `user-${index}`, text: index === 5 ? "Find the launch plan" : `Question ${index}` }),
		createConversationAgentMessage({ id: `assistant-${index}`, text: `Answer ${index}`, blocks: [] }),
	]);
}

/** 像会话页一样把跳转结果回灌给时间线，并把当前所在的消息位置显示出来供断言。 */
function NavigableTimeline({ initialIndex = 0, turns = 8 }: { initialIndex?: number; turns?: number }) {
	const [activeIndex, setActiveIndex] = useState(initialIndex);
	return (
		<>
			<MessageTimeline activeMessageIndex={activeIndex} messages={conversation(turns)} onNavigate={setActiveIndex} />
			<output aria-label="Active message">{activeIndex}</output>
		</>
	);
}

function activeMessage(): string | null {
	return screen.getByRole("status", { name: "Active message" }).textContent;
}

describe("MessageTimeline", () => {
	it("stays hidden below the long-conversation threshold", () => {
		render(<MessageTimeline activeMessageIndex={0} messages={conversation(7)} onNavigate={vi.fn()} />);
		expect(screen.queryByRole("button", { name: "View questions" })).toBeNull();
	});

	it("keeps the question list closed until the outline is opened", () => {
		render(<MessageTimeline activeMessageIndex={0} messages={conversation(8)} onNavigate={vi.fn()} />);

		expect(screen.getByRole("button", { name: "View questions" })).toBeTruthy();
		expect(screen.getByRole("button", { name: "Jump to Question 0" })).toBeTruthy();
		expect(screen.queryByRole("button", { name: "Question 0" })).toBeNull();
		expect(screen.queryByRole("searchbox", { name: "Search questions" })).toBeNull();
	});

	it("shows user questions rather than a turn-by-turn role list", async () => {
		render(<MessageTimeline activeMessageIndex={0} messages={conversation(8)} onNavigate={vi.fn()} />);
		const user = userEvent.setup();
		await user.click(screen.getByRole("button", { name: "View questions" }));

		expect(screen.getByRole("button", { name: "Question 0" })).toBeTruthy();
		expect(screen.getByRole("button", { name: "Find the launch plan" })).toBeTruthy();
		expect(screen.queryByRole("button", { name: "Answer 0" })).toBeNull();
		expect(screen.queryByText("Turn 1")).toBeNull();
	});

	it("filters by full conversation text and closes the stage after jumping to the match", async () => {
		render(<NavigableTimeline />);
		const user = userEvent.setup();
		await user.click(screen.getByRole("button", { name: "View questions" }));
		await user.type(screen.getByRole("searchbox", { name: "Search questions" }), "Answer 5");

		const match = screen.getByRole("button", { name: "Find the launch plan Answer 5" });
		expect(screen.queryByRole("button", { name: "Question 1" })).toBeNull();

		await user.click(match);
		expect(activeMessage()).toBe("11");
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("jumps to the first match when Enter is pressed in the search field", async () => {
		render(<NavigableTimeline />);
		const user = userEvent.setup();
		await user.click(screen.getByRole("button", { name: "View questions" }));
		await user.type(screen.getByRole("searchbox", { name: "Search questions" }), "launch{Enter}");

		expect(activeMessage()).toBe("10");
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("marks the question being read and states where it sits", async () => {
		render(<MessageTimeline activeMessageIndex={6} messages={conversation(8)} onNavigate={vi.fn()} />);
		await userEvent.click(screen.getByRole("button", { name: "View questions" }));

		const dialog = screen.getByRole("dialog", { name: "Questions" });
		expect(screen.getByRole("button", { name: "Question 3" }).getAttribute("aria-current")).toBe("location");
		expect(screen.getByRole("button", { name: "Question 2" }).getAttribute("aria-current")).toBeNull();
		expect(dialog.textContent).toContain("Total8");
		expect(dialog.textContent).toContain("You're atNo. 4");
	});

	it("keeps enough question text on a rail tick to preview several lines", () => {
		const question =
			"请帮我检查登录页提交后白屏的问题，控制台会出现 hydration mismatch，并对照最近一次改动里表单校验、错误边界和路由守卫的先后顺序，给出可以落地的修复建议。";
		const messages = Array.from({ length: 8 }).flatMap((_, index) => [
			createConversationUserMessage({ id: `user-${index}`, text: index === 0 ? question : `Question ${index}` }),
			createConversationAgentMessage({ id: `assistant-${index}`, text: `Answer ${index}`, blocks: [] }),
		]);
		render(<MessageTimeline activeMessageIndex={0} messages={messages} onNavigate={vi.fn()} />);

		expect(
			screen.getByRole("button", { name: /Jump to 请帮我检查登录页提交后白屏的问题/ }).textContent,
		).toContain("给出可以落地的修复建议");
	});

	it("jumps from a rail tick without opening the outline list", async () => {
		render(<NavigableTimeline initialIndex={6} />);

		await userEvent.click(screen.getByRole("button", { name: "Jump to Question 0" }));
		expect(activeMessage()).toBe("0");
		expect(screen.queryByRole("searchbox", { name: "Search questions" })).toBeNull();
	});

	it("closes the stage from its close button and returns focus to the rail", async () => {
		render(<MessageTimeline activeMessageIndex={0} messages={conversation(8)} onNavigate={vi.fn()} />);
		const user = userEvent.setup();
		await user.click(screen.getByRole("button", { name: "View questions" }));
		expect(document.activeElement).toBe(screen.getByRole("searchbox", { name: "Search questions" }));

		await user.click(screen.getByRole("button", { name: "Close question list" }));
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(document.activeElement).toBe(screen.getByRole("button", { name: "View questions" }));
	});

	it("closes the stage on Escape and clears the search", async () => {
		render(<MessageTimeline activeMessageIndex={0} messages={conversation(8)} onNavigate={vi.fn()} />);
		const user = userEvent.setup();
		await user.click(screen.getByRole("button", { name: "View questions" }));
		await user.type(screen.getByRole("searchbox", { name: "Search questions" }), "launch");
		await user.keyboard("{Escape}");
		expect(screen.queryByRole("dialog")).toBeNull();

		await user.click(screen.getByRole("button", { name: "View questions" }));
		expect((screen.getByRole("searchbox", { name: "Search questions" }) as HTMLInputElement).value).toBe("");
	});
});
