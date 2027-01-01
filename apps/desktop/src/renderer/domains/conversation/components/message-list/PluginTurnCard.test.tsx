// @vitest-environment jsdom
import type { PluginConversationTurn } from "@astravia-org/plugin-sdk";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({
		t: (key: string) =>
			({
				"pluginTurn.farsight": "Farsight",
				"pluginTurn.source.suggestion": "Suggestion",
				"pluginTurn.status.running": "Running",
				"pluginTurn.status.done": "Done",
				"pluginTurn.status.partial": "Partial",
				"pluginTurn.status.failed": "Failed",
				"pluginTurn.status.cancelled": "Stopped",
				"pluginTurn.instruction": "Your instruction: ",
				"pluginTurn.openPanel": "Open Farsight panel",
				"pluginTurn.openRecord": "View record",
			})[key] ?? key,
	}),
}));

vi.mock("@shared/components/RendererMarkdownContent", () => ({
	RendererMarkdownContent: ({ text, className }: { text: string; className?: string }) => (
		<div data-markdown className={className}>
			{text}
		</div>
	),
}));

import { PluginTurnCard } from "./PluginTurnCard";

const turn: PluginConversationTurn = {
	id: "turn-1",
	pluginId: "farsight",
	source: "suggestion",
	goal: "打开应用查看内容",
	actions: [{ id: "a1", text: "打开应用", status: "done" }],
	reply: "# 推荐结果",
	status: "done",
	startedAt: 1000,
	endedAt: 2000,
};

afterEach(cleanup);

describe("PluginTurnCard", () => {
	it("renders the final result with host message and markdown styles", () => {
		const { container } = render(
			<PluginTurnCard
				turn={{
					...turn,
					artifacts: [{ kind: "markdown", name: "推荐影片.md", path: "/workspace/推荐影片.md" }],
				}}
			/>,
		);
		const card = container.querySelector("[data-plugin-turn='turn-1']");
		expect(card?.getAttribute("class")).toContain("group/plugin-turn");
		expect(card?.getAttribute("class")).toContain("bg-card");
		expect(card?.getAttribute("class")).toContain("rounded-xl");
		expect(card?.querySelector("[data-message-layout-part='header']")).not.toBeNull();
		expect(screen.getByText("Farsight")).toBeTruthy();
		expect(screen.getByText("Suggestion")).toBeTruthy();
		expect(screen.getByText("Done")).toBeTruthy();
		expect(screen.getByText(/打开应用查看内容/)).toBeTruthy();
		expect(screen.getByText("# 推荐结果")).toBeTruthy();
		expect(screen.getByText(/\[推荐影片\.md\]\(<\/workspace\/推荐影片\.md>\)/)).toBeTruthy();
	});

	it("does not render running, utility-only, cancelled or empty turns in the conversation", () => {
		const cases: PluginConversationTurn[] = [
			{ ...turn, status: "running", reply: "正在输出", endedAt: undefined },
			{
				...turn,
				reply: "已中止当前 Agent。",
				actions: [{ id: "stop", text: "中止 Agent", status: "done", kind: "agent_stop" }],
			},
			{ ...turn, status: "cancelled", reply: "" },
			{ ...turn, status: "done", reply: "" },
		];
		for (const candidate of cases) {
			const { container, unmount } = render(<PluginTurnCard turn={candidate} />);
			expect(container.querySelector("[data-plugin-turn]")).toBeNull();
			unmount();
		}
	});

	it("opens the conversation-area record page from the final result card", () => {
		window.location.hash = "";
		const { container } = render(
			<PluginTurnCard
				turn={{
					...turn,
					recordRef: { recordType: "execution", recordId: "exec-9", title: "任务 A" },
				}}
			/>,
		);
		const button = container.querySelector("[data-plugin-record-open='exec-9']") as HTMLButtonElement | null;
		expect(button).not.toBeNull();
		expect(container.querySelectorAll("button")).toHaveLength(1);
		button!.click();
		expect(decodeURIComponent(window.location.hash)).toBe("#/record/farsight/execution/exec-9?title=任务 A");
	});

	it("shows failure details and plain artifact names on partial results", () => {
		render(
			<PluginTurnCard
				turn={{
					...turn,
					status: "partial",
					reply: "部分完成",
					error: "步骤 2 失败",
					artifacts: [{ kind: "other", name: "执行日志" }],
				}}
			/>,
		);
		expect(screen.getByText("Partial")).toBeTruthy();
		expect(screen.getByText("步骤 2 失败")).toBeTruthy();
		expect(screen.getByText("执行日志")).toBeTruthy();
	});
});
