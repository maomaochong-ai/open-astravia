// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PluginRecordMessage } from "@astravia-org/plugin-sdk";
import type { FarsightExecutionRecord } from "../src/model";
import { FarsightRecordView } from "../src/record-view";
import { setFarsightRepository, type FarsightRepository } from "../src/repository";
import { setFarsightRuntime } from "../src/runtime";

vi.mock("@astravia-org/plugin-sdk", async () => {
	const zh = (await import("../locales/zh.json")).default as Record<string, string>;
	return {
		useTranslation: () => ({
			locale: "zh",
			t: (key: string, params?: Record<string, string | number>) => {
				const raw = zh[key] ?? key;
				if (!params) return raw;
				return raw.replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
					name in params ? String(params[name]) : match,
				);
			},
		}),
	};
});

const record: FarsightExecutionRecord = {
	id: "exec-detail",
	goal: "打开新闻页面并总结",
	source: "text",
	startedAt: "2026-01-01T00:00:00.000Z",
	durationMs: 75_000,
	rounds: 7,
	status: "done",
	steps: [
		{ text: "打开新闻页面", target: "https://example.com/news", status: "done", round: 1 },
		{ text: "保存新闻.md", kind: "file", target: "/tmp/新闻.md", status: "done", round: 1 },
	],
	agentReply: "已打开新闻页面：\nhttps://example.com/news",
	agentSessionPath: "/sessions/farsight-task.jsonl",
	trace: [
		{ id: "trace-1", kind: "model", round: 1, status: "done", text: 'open "https://example.com/news"' },
	],
};

function makeRepository(): FarsightRepository {
	return {
		list: vi.fn(async () => [record]),
		save: vi.fn(async () => undefined),
		read: vi.fn(async (id: string) => (id === record.id ? record : null)),
	};
}

afterEach(() => {
	cleanup();
	setFarsightRepository(null);
	setFarsightRuntime(null);
});

describe("FarsightRecordView", () => {
	it("delegates record messages to the host message list renderer", async () => {
		setFarsightRepository(makeRepository());
		setFarsightRuntime({} as never);
		let received: readonly PluginRecordMessage[] = [];
		const renderMessageList = vi.fn((messages: readonly PluginRecordMessage[]) => {
			received = messages;
			return (
				<ul data-host-message-list>
					{messages.map((message) => (
						<li key={message.id} data-role={message.role}>
							{message.text}
						</li>
					))}
				</ul>
			);
		});
		const { container } = render(
			<FarsightRecordView
				pluginId="farsight"
				recordType="execution"
				recordId="exec-detail"
				renderMessageList={renderMessageList}
			/>,
		);
		expect(await screen.findByText("打开新闻页面并总结")).toBeTruthy();
		expect(renderMessageList).toHaveBeenCalledTimes(1);
		expect(received.map((message) => message.role)).toEqual(["user", "assistant", "assistant"]);
		expect(received[0]?.text).toBe("打开新闻页面并总结");
		expect(received[1]?.text).toBe('open "https://example.com/news"');
		expect(received[2]?.text).toContain("已打开新闻页面");
		expect(container.querySelector("[data-host-message-list]")).toBeTruthy();
		expect(container.querySelector("[data-farsight-record-view]")).toBeTruthy();
	});

	it("shows a missing state when the record no longer exists", async () => {
		setFarsightRepository({
			list: vi.fn(async () => []),
			save: vi.fn(async () => undefined),
			read: vi.fn(async () => null),
		});
		render(<FarsightRecordView pluginId="farsight" recordType="execution" recordId="missing" />);
		expect(await screen.findByText("暂无执行记录")).toBeTruthy();
	});
});
