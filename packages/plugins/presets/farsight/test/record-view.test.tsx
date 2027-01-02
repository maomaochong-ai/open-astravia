// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PluginRecordMessage } from "@astravia-org/plugin-sdk";
import { FarsightActivityStore, setFarsightActivityStore } from "../src/activity-store";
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
	setFarsightActivityStore(null);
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
		expect(received.map((message) => message.role)).toEqual([
			"user",
			"assistant",
			"assistant",
			"assistant",
		]);
		expect(received[0]?.text).toBe("打开新闻页面并总结");
		expect(received[1]?.text).toContain("已完成 2 步");
		expect(received[1]?.text).toContain("打开新闻页面");
		expect(received[2]?.text).toBe('open "https://example.com/news"');
		expect(received[3]?.text).toContain("已打开新闻页面");
		expect(container.querySelector("[data-host-message-list]")).toBeTruthy();
		expect(container.querySelector("[data-farsight-record-view]")).toBeTruthy();
	});

	it("renders persisted audit events once and keeps formatting readable", async () => {
		const eventRecord: FarsightExecutionRecord = {
			...record,
			id: "exec-events",
			events: [
				{ id: "evt-1", at: "2026-01-01T00:00:01.000Z", type: "transcript", source: "text", text: "打开设置" },
				{ id: "evt-2", at: "2026-01-01T00:00:02.000Z", type: "command", via: "quick", text: "已发送。" },
				{ id: "evt-3", at: "2026-01-01T00:00:03.000Z", type: "safety", decision: "confirmed", text: "删除临时文件" },
				{ id: "evt-4", at: "2026-01-01T00:00:04.000Z", type: "service", text: "宿主已回复" },
				{ id: "evt-4", at: "2026-01-01T00:00:04.000Z", type: "service", text: "宿主已回复" },
			],
		};
		setFarsightRepository({
			list: vi.fn(async () => [eventRecord]),
			save: vi.fn(async () => undefined),
			read: vi.fn(async (id: string) => (id === eventRecord.id ? eventRecord : null)),
		});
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
		render(
			<FarsightRecordView
				pluginId="farsight"
				recordType="execution"
				recordId="exec-events"
				renderMessageList={renderMessageList}
			/>,
		);
		expect(await screen.findByText("打开新闻页面并总结")).toBeTruthy();
		const audit = received.find((message) => message.id === "exec-events-events");
		expect(audit?.role).toBe("assistant");
		expect(audit?.text).toContain("文字指令 · 打开设置");
		expect(audit?.text).toContain("快速规则 · 已发送。");
		expect(audit?.text).toContain("已确认 · 删除临时文件");
		expect(audit?.text).toContain("服务事件 · 宿主已回复");
		expect(audit?.text.match(/宿主已回复/g)?.length).toBe(1);
	});

	it("falls back to its own compact message list when the host renderer is unavailable", async () => {
		const eventRecord: FarsightExecutionRecord = {
			...record,
			id: "exec-fallback",
			events: [
				{ id: "evt-fallback", at: "2026-01-01T00:00:01.000Z", type: "service", text: "回退事件" },
			],
		};
		setFarsightRepository({
			list: vi.fn(async () => [eventRecord]),
			save: vi.fn(async () => undefined),
			read: vi.fn(async (id: string) => (id === eventRecord.id ? eventRecord : null)),
		});
		const { container } = render(
			<FarsightRecordView pluginId="farsight" recordType="execution" recordId="exec-fallback" />,
		);
		expect(await screen.findByText("打开新闻页面并总结")).toBeTruthy();
		expect(screen.getByText(/回退事件/)).toBeTruthy();
		expect(screen.getByText(/已打开新闻页面/)).toBeTruthy();
		expect(container.querySelector("[data-farsight-record-view]")).toBeTruthy();
	});

	it("streams live execution updates and keeps the latest snapshot when the run ends", async () => {
		const store = new FarsightActivityStore();
		setFarsightActivityStore(store);
		const saved = new Map<string, FarsightExecutionRecord>();
		const listeners = new Set<() => void>();
		const repository: FarsightRepository = {
			list: vi.fn(async () => [...saved.values()]),
			save: vi.fn(async (next) => {
				saved.set(next.id, next);
				for (const listener of listeners) listener();
			}),
			read: vi.fn(async (id: string) => saved.get(id) ?? null),
			subscribe: (listener) => {
				listeners.add(listener);
				return () => listeners.delete(listener);
			},
		};
		setFarsightRepository(repository);
		setFarsightRuntime({} as never);
		let received: readonly PluginRecordMessage[] = [];
		const renderMessageList = vi.fn((messages: readonly PluginRecordMessage[]) => {
			received = messages;
			return (
				<ul data-host-message-list>
					{messages.map((message) => (
						<li
							key={message.id}
							data-role={message.role}
							data-streaming={message.streaming ? "true" : undefined}
						>
							{message.text}
						</li>
					))}
				</ul>
			);
		});
		act(() => {
			store.beginExecution({
				recordId: "exec-live",
				goal: "实时任务",
				source: "voice",
				mode: "drive",
				target: "own-window",
				steps: [],
				trace: [{ id: "trace-1", kind: "model", text: "正在规划", status: "streaming" }],
				sessionId: "session-1",
			});
		});
		render(
			<FarsightRecordView
				pluginId="farsight"
				recordType="execution"
				recordId="exec-live"
				renderMessageList={renderMessageList}
			/>,
		);
		expect(await screen.findByText("实时任务")).toBeTruthy();
		expect(received.find((message) => message.text === "正在规划")?.streaming).toBe(true);
		expect(document.querySelector('[data-streaming="true"]')).not.toBeNull();

		act(() => {
			store.updateExecution({
				trace: [{ id: "trace-1", kind: "model", text: "正在规划", status: "done" }],
				agentReply: "实时回复",
				steps: [{ id: "step-1", text: "打开页面", target: "-", status: "running", round: 1 }],
			});
		});
		await waitFor(() => {
			expect(received.find((message) => message.text === "实时回复")?.streaming).toBe(true);
		});
		expect(received.some((message) => message.text.includes("打开页面"))).toBe(true);

		const finalRecord: FarsightExecutionRecord = {
			id: "exec-live",
			goal: "实时任务",
			source: "voice",
			startedAt: new Date().toISOString(),
			durationMs: 100,
			rounds: 1,
			status: "done",
			steps: [{ id: "step-1", text: "打开页面", target: "-", status: "done", round: 1 }],
			agentReply: "最终回复",
			trace: [{ id: "trace-1", kind: "model", text: "正在规划", status: "done" }],
			events: [{ id: "evt-live", at: new Date().toISOString(), type: "service", text: "宿主已回复" }],
		};
		await act(async () => {
			await repository.save(finalRecord);
		});
		act(() => store.clearActive());
		// 活动结束后在落盘快照刷新完成前仍显示实时快照，不闪回缺失状态。
		expect(screen.getByText(/实时回复/)).toBeTruthy();
		await waitFor(() => {
			expect(received.find((message) => message.text === "最终回复")?.streaming).toBe(false);
		});
		expect(screen.getByText(/宿主已回复/)).toBeTruthy();
		expect(store.getState().active).toBeNull();
	});

	it("streams the host agent reply over the persisted placeholder until the final record loads", async () => {
		const store = new FarsightActivityStore();
		setFarsightActivityStore(store);
		const placeholder: FarsightExecutionRecord = {
			...record,
			id: "exec-host-stream",
			agentReply: "已发给 Agent 执行。",
			status: "done",
			trace: [],
		};
		setFarsightRepository({
			list: vi.fn(async () => [placeholder]),
			save: vi.fn(async () => undefined),
			read: vi.fn(async (id: string) => (id === placeholder.id ? placeholder : null)),
		});
		setFarsightRuntime({} as never);
		let received: readonly PluginRecordMessage[] = [];
		const renderMessageList = vi.fn((messages: readonly PluginRecordMessage[]) => {
			received = messages;
			return (
				<ul data-host-message-list>
					{messages.map((message) => (
						<li key={message.id} data-streaming={message.streaming ? "true" : undefined}>
							{message.text}
						</li>
					))}
				</ul>
			);
		});
		render(
			<FarsightRecordView
				pluginId="farsight"
				recordType="execution"
				recordId="exec-host-stream"
				renderMessageList={renderMessageList}
			/>,
		);
		expect(await screen.findByText("打开新闻页面并总结")).toBeTruthy();

		act(() => {
			store.beginHostReplyStream("exec-host-stream", "session-host");
			store.updateHostReplyText("exec-host-stream", "正在整理第一段");
		});
		await waitFor(() => {
			const reply = received.find((message) => message.id === "exec-host-stream-reply");
			expect(reply?.text).toBe("正在整理第一段");
			expect(reply?.streaming).toBe(true);
		});
		expect(document.querySelector('[data-streaming="true"]')).not.toBeNull();

		// 回复落盘但记录页还没刷新时，流式快照已标记完成，仍不能闪回占位文案。
		act(() => store.finishHostReplyStream("exec-host-stream", "最终宿主回复"));
		await waitFor(() => {
			const reply = received.find((message) => message.id === "exec-host-stream-reply");
			expect(reply?.text).toBe("最终宿主回复");
			expect(reply?.streaming).toBe(false);
		});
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
