// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FarsightActivityPanel } from "../src/activity-panel";
import { FarsightActivityStore, setFarsightActivityStore } from "../src/activity-store";
import type { FarsightCompanion } from "../src/companion";
import type { FarsightExecutionRecord } from "../src/model";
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

function record(id: string, goal: string): FarsightExecutionRecord {
	return {
		id,
		goal,
		startedAt: "2026-01-01T00:00:00.000Z",
		durationMs: 1200,
		rounds: 1,
		status: "done",
		steps: [],
	};
}

function makeRepository(initial: FarsightExecutionRecord[]) {
	const records = [...initial];
	const listeners = new Set<() => void>();
	const repository: FarsightRepository & { records: FarsightExecutionRecord[]; emit: () => void } = {
		records,
		emit: () => {
			for (const listener of listeners) listener();
		},
		list: vi.fn(async () => [...records]),
		save: vi.fn(async () => undefined),
		read: vi.fn(async () => null),
		subscribe: (listener) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
	};
	return repository;
}

function installRuntime(getPermissionStatus: () => Promise<unknown> = async () => ({
	supported: true,
	microphone: true,
	accessibility: true,
	screenRecording: true,
})) {
	const store = new FarsightActivityStore();
	const companion = {
		getPermissionStatus,
		isBusy: () => false,
		cancel: () => undefined,
		handleTranscript: async () => null,
	} as unknown as FarsightCompanion;
	setFarsightActivityStore(store);
	setFarsightRuntime({ store, companion });
	return store;
}

afterEach(() => {
	cleanup();
	setFarsightRepository(null);
	setFarsightActivityStore(null);
	setFarsightRuntime(null);
});

describe("FarsightActivityPanel", () => {
	it("refreshes execution history when the repository or active execution changes", async () => {
		const repository = makeRepository([record("exec-a", "第一条历史")]);
		setFarsightRepository(repository);
		const store = installRuntime();
		render(<FarsightActivityPanel />);

		fireEvent.click(screen.getByRole("button", { name: "历史" }));

vi.mock("@astravia-org/theme-ui/plugin-ui", () => ({
	SegmentedControl: ({ items, value, onChange }: { items: readonly { key: string; label: string }[]; value: string; onChange: (key: string) => void }) => (
		<div role="tablist">
			{items.map((item) => (
				<button key={item.key} type="button" aria-pressed={item.key === value} onClick={() => onChange(item.key)}>
					{item.label}
				</button>
			))}
		</div>
	),
}));

		expect(await screen.findByText("第一条历史")).toBeTruthy();

		repository.records.push(record("exec-b", "刚完成的历史"));
		act(() => repository.emit());
		expect(await screen.findByText("刚完成的历史")).toBeTruthy();

		repository.records.push(record("exec-c", "执行结束后刷新"));
		act(() => {
			store.beginExecution({ goal: "新的执行", mode: "drive", target: "own-window", steps: [] });
			store.clearActive();
		});
		expect(await screen.findByText("执行结束后刷新")).toBeTruthy();
	});

	it("opens a delegated agent-session record directly in the host conversation viewer", async () => {
		const opener = vi.fn();
		const repository = makeRepository([
			{
				...record("exec-agent", "搜索 GitHub 资料并整理 Markdown"),
				agentSessionPath: "/sessions/farsight-task.jsonl",
			},
		]);
		setFarsightRepository(repository);
		setFarsightActivityStore(new FarsightActivityStore());
		setFarsightRuntime({
			store: new FarsightActivityStore(),
			companion: { getPermissionStatus: async () => ({ supported: true, microphone: true, accessibility: true, screenRecording: true }) } as unknown as FarsightCompanion,
			openSessionRecord: opener,
		});
		render(<FarsightActivityPanel />);
		fireEvent.click(screen.getByRole("button", { name: "历史" }));
		fireEvent.click(await screen.findByText("搜索 GitHub 资料并整理 Markdown"));
		expect(opener).toHaveBeenCalledWith("/sessions/farsight-task.jsonl", "搜索 GitHub 资料并整理 Markdown");
	});

	it("shows the full reply and target URL in history record detail", async () => {
		const url = "https://example.com/news";
		const reply = `已打开新闻页面：\n${url}`;
		const repository = makeRepository([
			{
				...record("exec-url", "打开新闻页面"),
				steps: [{ text: "打开新闻页面", target: url, status: "done", note: "完成", round: 1 }],
				agentReply: reply,
				trace: [
					{ id: "trace-1", kind: "model", round: 1, status: "done", text: "open \"https://example.com/news\"" },
					{ id: "trace-2", kind: "reply", status: "done", text: reply },
				],
			},
		]);
		setFarsightRepository(repository);
		installRuntime();
		render(<FarsightActivityPanel />);
		fireEvent.click(screen.getByRole("button", { name: "历史" }));
		expect(await screen.findByText("打开新闻页面")).toBeTruthy();
		fireEvent.click(screen.getByText("打开新闻页面"));
		expect(await screen.findAllByText(url)).toBeTruthy();
		expect(screen.getByText(/已打开新闻页面/)).toBeTruthy();
		expect(screen.getByText("Agent 思考 / 模型规划")).toBeTruthy();
		expect(screen.getByText(/第 1 轮规划/)).toBeTruthy();
		expect(screen.getByText(/open "https:\/\/example.com\/news"/)).toBeTruthy();
	});

	it("renders interpolated round, history and record labels instead of raw placeholder braces", async () => {
		const repository = makeRepository([
			{
				...record("exec-placeholder", "点发送"),
				steps: [{ text: "点发送", target: "#1", status: "done", round: 1 }],
			},
		]);
		setFarsightRepository(repository);
		installRuntime();
		render(<FarsightActivityPanel />);

		fireEvent.click(screen.getByRole("button", { name: "历史" }));
		expect(await screen.findByText("1 步")).toBeTruthy();
		expect(screen.getByText("1 完成")).toBeTruthy();
		fireEvent.click(screen.getByText("点发送"));
		expect(await screen.findByText("1s · 1 轮")).toBeTruthy();
	});

	it("treats unknown or failed permission checks as not granted", async () => {
		const repository = makeRepository([]);
		setFarsightRepository(repository);
		installRuntime(async () => {
			throw new Error("permission probe failed");
		});
		render(<FarsightActivityPanel />);

		expect(await screen.findByText("麦克风 · 需开启")).toBeTruthy();
		expect(screen.getByText("辅助功能 · 需开启")).toBeTruthy();
		expect(screen.getByText("屏幕录制 · 需开启")).toBeTruthy();
	});

	it("keeps the goal and execution layout while idle and reflects live listening", () => {
		const repository = makeRepository([]);
		setFarsightRepository(repository);
		const store = installRuntime();
		render(<FarsightActivityPanel />);

		expect(screen.getByText("目标分解")).toBeTruthy();
		expect(screen.getByText("执行概览")).toBeTruthy();
		expect(screen.getByText("待命")).toBeTruthy();

		act(() => {
			store.setListening(true);
			store.setPartial("打开设置");
		});
		expect(screen.getByText("聆听中")).toBeTruthy();
		expect(screen.getByText("打开设置")).toBeTruthy();

		act(() => store.setListening(false));
		expect(screen.queryByText("聆听中")).toBeNull();
		expect(screen.queryByText("打开设置")).toBeNull();
	});

	it("shows execution cards in the feed with expand-more and opens the record", async () => {
		const repository = makeRepository([
			{
				...record("exec-feed", "打开新闻页面"),
				steps: [
					{ text: "打开新闻页面", target: "https://example.com/news", status: "done", note: "完成" },
					{ text: "滚动向下", target: "-", status: "done", note: "完成" },
					{ text: "滚动向下", target: "-", status: "done", note: "完成" },
				],
				agentReply: "已打开新闻页面",
				trace: [{ id: "t1", kind: "model", round: 1, status: "done", text: "open \"https://example.com/news\"" }],
			},
		]);
		setFarsightRepository(repository);
		installRuntime();
		render(<FarsightActivityPanel />);
		fireEvent.click(screen.getByRole("button", { name: "活动流" }));
		expect(await screen.findByText(/展开查看更多/)).toBeTruthy();
		fireEvent.click(screen.getByText(/展开查看更多/));
		expect(screen.getByText("收起")).toBeTruthy();
		fireEvent.click(screen.getAllByText("打开新闻页面")[0]!);
		expect(await screen.findByText("1s · 1 轮")).toBeTruthy();
	});

	it("filters history records by time range", async () => {
		const old = new Date(Date.now() - 40 * 86_400_000).toISOString();
		const repository = makeRepository([
			{ ...record("exec-recent", "今天的记录"), startedAt: new Date().toISOString() },
			{ ...record("exec-old", "很久以前的记录"), startedAt: old },
		]);
		setFarsightRepository(repository);
		installRuntime();
		render(<FarsightActivityPanel />);
		fireEvent.click(screen.getByRole("button", { name: "历史" }));
		expect(await screen.findByText("今天的记录")).toBeTruthy();
		expect(screen.getByText("很久以前的记录")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "今天" }));
		expect(screen.queryByText("很久以前的记录")).toBeNull();
		expect(screen.getByText("今天的记录")).toBeTruthy();
	});

	it("omits the timeline connector on the bottom-most (oldest) activity row", () => {
		const repository = makeRepository([]);
		setFarsightRepository(repository);
		const store = installRuntime();
		store.pushEvent({ type: "service", text: "较早的事件" });
		store.pushEvent({ type: "service", text: "最新的事件" });
		const { container } = render(<FarsightActivityPanel />);

		fireEvent.click(screen.getByRole("button", { name: "活动流" }));
		const rows = [...container.querySelectorAll("[data-farsight-feed-event]")];
		expect(rows).toHaveLength(2);
		expect(rows[0]?.textContent).toContain("最新的事件");
		expect(rows[1]?.textContent).toContain("较早的事件");
		expect(rows[0]?.querySelector(".w-px.flex-1")).toBeTruthy();
		expect(rows[1]?.querySelector(".w-px.flex-1")).toBeNull();
	});
});

