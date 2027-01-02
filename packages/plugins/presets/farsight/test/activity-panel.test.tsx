// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FARSIGHT_ACTIVITY_VIEW_STORAGE_KEY, FarsightActivityPanel } from "../src/activity-panel";
import { FarsightActivityStore, setFarsightActivityStore } from "../src/activity-store";
import type { FarsightCompanion } from "../src/companion";
import type { FarsightExecutionRecord } from "../src/model";
import { setFarsightRepository, type FarsightRepository } from "../src/repository";
import { setFarsightRuntime, type FarsightRuntime } from "../src/runtime";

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

vi.mock("@astravia-org/ui", () => ({
	ButtonGroup: ({
		children,
		...props
	}: React.ComponentProps<"div"> & { variant?: string; shape?: string }) => (
		<div data-slot="button-group" {...props}>
			{children}
		</div>
	),
	ButtonGroupItem: ({
		label,
		active,
		onClick,
		"aria-pressed": ariaPressed,
		...props
	}: React.ComponentProps<"button"> & { label?: React.ReactNode; active?: boolean }) => (
		<button
			type="button"
			data-active={active ? "true" : undefined}
			aria-pressed={ariaPressed ?? (active ? true : undefined)}
			onClick={onClick}
			{...props}
		>
			{label}
		</button>
	),
}));

vi.mock("@astravia-org/theme-ui/plugin-ui", () => ({
	Markdown: ({ text, className }: { text: string; className?: string }) => (
		<div data-markdown data-markdown-renderer="host" className={className}>
			{text}
		</div>
	),
	SegmentedControl: ({
		items,
		value,
		onChange,
	}: {
		items: readonly { key: string; label: string }[];
		value: string;
		onChange: (key: string) => void;
	}) => (
		<div role="tablist">
			{items.map((item) => (
				<button key={item.key} type="button" aria-pressed={item.key === value} onClick={() => onChange(item.key)}>
					{item.label}
				</button>
			))}
		</div>
	),
}));

function record(id: string, goal: string): FarsightExecutionRecord {
	return {
		id,
		goal,
		startedAt: "2026-01-01T00:00:00.000Z",
		durationMs: 1200,
		rounds: 1,
		status: "done",
		steps: [],
		sessionId: "session-1",
	};
}

function landingRecord(id: string, goal: string): FarsightExecutionRecord {
	return {
		...record(id, goal),
		steps: [{ text: "保存文件", kind: "file", target: `/tmp/${id}.md`, status: "done", round: 1 }],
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
		read: vi.fn(async (id: string) => records.find((item) => item.id === id) ?? null),
		subscribe: (listener) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
	};
	return repository;
}

function installRuntime(
	getPermissionStatus: () => Promise<unknown> = async () => ({
		supported: true,
		microphone: true,
		accessibility: true,
		screenRecording: true,
	}),
	overrides: Partial<FarsightRuntime> = {},
	companionOverrides: Record<string, unknown> = {},
) {
	const store = new FarsightActivityStore();
	store.setConversationId("session-1");
	const companion = {
		getPermissionStatus,
		isBusy: () => false,
		cancel: () => undefined,
		handleTranscript: async () => null,
		resolveConfirm: async () => null,
		...companionOverrides,
	} as unknown as FarsightCompanion;
	setFarsightActivityStore(store);
	setFarsightRuntime({ store, companion, ...overrides });
	return store;
}

afterEach(() => {
	cleanup();
	window.localStorage.removeItem(FARSIGHT_ACTIVITY_VIEW_STORAGE_KEY);
	setFarsightRepository(null);
	setFarsightActivityStore(null);
	setFarsightRuntime(null);
});

describe("FarsightActivityPanel", () => {
	it("refreshes execution history when the repository or active execution changes", async () => {
		const repository = makeRepository([landingRecord("exec-a", "第一条历史")]);
		setFarsightRepository(repository);
		const store = installRuntime();
		render(<FarsightActivityPanel />);

		fireEvent.click(screen.getByRole("button", { name: "交付成果" }));
		expect(await screen.findByText("第一条历史")).toBeTruthy();

		repository.records.push(landingRecord("exec-b", "刚完成的历史"));
		act(() => repository.emit());
		expect(await screen.findByText("刚完成的历史")).toBeTruthy();

		repository.records.push(landingRecord("exec-c", "执行结束后刷新"));
		act(() => {
			store.beginExecution({ goal: "新的执行", mode: "drive", target: "own-window", steps: [] });
			store.clearActive();
		});
		expect(await screen.findByText("执行结束后刷新")).toBeTruthy();
	});

	it("opens a delegated agent-session deliverable directly in the host conversation viewer", async () => {
		const opener = vi.fn();
		const repository = makeRepository([
			{
				...record("exec-agent", "搜索 GitHub 资料并整理 Markdown"),
				agentSessionPath: "/sessions/farsight-task.jsonl",
			},
		]);
		setFarsightRepository(repository);
		installRuntime(undefined, { openSessionRecord: opener });
		render(<FarsightActivityPanel />);
		fireEvent.click(screen.getByRole("button", { name: "交付成果" }));
		expect(await screen.findByText("搜索 GitHub 资料并整理 Markdown")).toBeTruthy();
		fireEvent.click(document.querySelector('[data-farsight-deliverable-session="/sessions/farsight-task.jsonl"]')!);
		expect(opener).toHaveBeenCalledWith(
			"/sessions/farsight-task.jsonl",
			"搜索 GitHub 资料并整理 Markdown",
		);
	});

	it("opens file deliverables through the host file preview with the record group", async () => {
		const previewFile = vi.fn();
		const repository = makeRepository([
			{
				...record("exec-files", "保存两份报告"),
				steps: [
					{ text: "保存 a.md", kind: "file", target: "/tmp/a.md", status: "done", round: 1 },
					{ text: "保存 b.md", kind: "file", target: "/tmp/b.md", status: "done", round: 1 },
				],
			},
		]);
		setFarsightRepository(repository);
		installRuntime(undefined, { previewFile });
		render(<FarsightActivityPanel />);
		fireEvent.click(screen.getByRole("button", { name: "交付成果" }));
		expect(await screen.findByText("保存两份报告")).toBeTruthy();
		fireEvent.click(document.querySelector('[data-farsight-deliverable-file="/tmp/b.md"]')!);
		expect(previewFile).toHaveBeenCalledWith(
			{ path: "/tmp/b.md", name: "b.md" },
			[
				{ path: "/tmp/a.md", name: "a.md" },
				{ path: "/tmp/b.md", name: "b.md" },
			],
		);
	});

	it("keeps execution records as an index and opens the conversation-area record page", async () => {
		const openRecordView = vi.fn();
		const repository = makeRepository([
			{
				...record("exec-url", "打开新闻页面"),
				agentReply: "已打开新闻页面",
				steps: [
					{ text: "打开新闻页面", target: "https://example.com/news", status: "done", round: 1 },
					{ text: "保存新闻.md", kind: "file", target: "/tmp/新闻.md", status: "done", round: 1 },
				],
			},
		]);
		setFarsightRepository(repository);
		installRuntime(undefined, { openRecordView });
		render(<FarsightActivityPanel />);
		expect(await screen.findByText("目标：打开新闻页面")).toBeTruthy();
		expect(screen.queryByText("回放")).toBeNull();
		expect(document.querySelector("[data-farsight-goal-card]")?.textContent).not.toContain("语音指令");
		expect(document.querySelector("[data-farsight-goal-card]")?.textContent).not.toContain("当前轮次");

		fireEvent.click(screen.getByRole("button", { name: "执行对话" }));
		const row = document.querySelector('[data-farsight-board-record="exec-url"]') as HTMLButtonElement | null;
		expect(row).not.toBeNull();
		fireEvent.click(row!);
		expect(openRecordView).toHaveBeenCalledWith("execution", "exec-url");
		expect(document.querySelector('[data-farsight-board-record="exec-url"]')).not.toBeNull();
	});

	it("renders interpolated local labels in the board, filters and deliverables", async () => {
		const repository = makeRepository([
			{
				...record("exec-placeholder", "点发送"),
				agentSessionPath: "/sessions/placeholder.jsonl",
				steps: [{ text: "点发送", target: "#1", status: "done", round: 1 }],
			},
		]);
		setFarsightRepository(repository);
		installRuntime();
		render(<FarsightActivityPanel />);

		fireEvent.click(screen.getByRole("button", { name: "交付成果" }));
		expect(await screen.findByText("1 步")).toBeTruthy();
		expect(screen.getByText("1 完成")).toBeTruthy();
		expect(document.body.textContent).not.toMatch(/\{\{[a-zA-Z]+\}\}/);
	});

	it("treats unknown or failed permission checks as not granted for the frontmost target", async () => {
		const { writeFarsightPrefs } = await import("../src/preferences");
		writeFarsightPrefs({ controlTarget: "frontmost", screenControl: true });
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

	it("only asks for microphone permission when controlling this window", async () => {
		const { writeFarsightPrefs } = await import("../src/preferences");
		writeFarsightPrefs({ controlTarget: "own-window", screenControl: true });
		const repository = makeRepository([]);
		setFarsightRepository(repository);
		installRuntime(async () => ({
			supported: true,
			microphone: false,
			accessibility: false,
			screenRecording: false,
		}));
		render(<FarsightActivityPanel />);

		expect(await screen.findByText("麦克风 · 需开启")).toBeTruthy();
		expect(screen.queryByText("辅助功能 · 需开启")).toBeNull();
		expect(screen.queryByText("屏幕录制 · 需开启")).toBeNull();
	});

	it("keeps the goal and execution layout while idle and moves live listening into Wind Ear", () => {
		const repository = makeRepository([]);
		setFarsightRepository(repository);
		const store = installRuntime();
		render(<FarsightActivityPanel />);

		expect(screen.getByText("待命")).toBeTruthy();
		expect(document.querySelector('[data-slot="button-group"]')).not.toBeNull();
		expect(screen.getByRole("button", { name: "任务概览" }).getAttribute("aria-pressed")).toBe("true");
		expect(screen.getByText(/使用语音或文字下达指令/)).toBeTruthy();
		expect(document.querySelector("[data-farsight-goal-card]")).not.toBeNull();
		expect(document.querySelector('[data-farsight-listening]')).toBeNull();
		// 顺风耳页签位于执行对话左侧。
		const tabs = screen.getAllByRole("button").map((button) => button.textContent?.trim());
		expect(tabs.indexOf("顺风耳")).toBeGreaterThan(tabs.indexOf("任务概览"));
		expect(tabs.indexOf("顺风耳")).toBeLessThan(tabs.indexOf("执行对话"));

		act(() => {
			store.setListening(true);
			store.setPartial("打开设置");
			store.setLevels([65, 35, 80]);
		});
		expect(document.querySelector('[data-farsight-listening-active="true"]')).not.toBeNull();
		expect(document.querySelector("[data-farsight-levels]")).not.toBeNull();
		expect(screen.getByText("打开设置")).toBeTruthy();
		expect(screen.getByRole("button", { name: "顺风耳" }).getAttribute("aria-pressed")).toBe("true");

		fireEvent.click(screen.getByRole("button", { name: "执行对话" }));
		expect(document.querySelector('[data-farsight-listening]')).toBeNull();
		expect(screen.queryByText("打开设置")).toBeNull();
		// 概览同样不再承载聆听区。
		fireEvent.click(screen.getByRole("button", { name: "任务概览" }));
		expect(screen.queryByText("打开设置")).toBeNull();

		act(() => store.setListening(false));
		fireEvent.click(screen.getByRole("button", { name: "顺风耳" }));
		expect(document.querySelector('[data-farsight-listening-active="false"]')).not.toBeNull();
	});

	it("hides records and active runs from other or deleted conversations", async () => {
		const repository = makeRepository([
			record("exec-a", "当前会话任务"),
			{ ...record("exec-b", "其他会话任务"), sessionId: "session-2" },
		]);
		setFarsightRepository(repository);
		const store = installRuntime();
		render(<FarsightActivityPanel />);
		fireEvent.click(screen.getByRole("button", { name: "执行对话" }));
		expect(await screen.findByText("当前会话任务")).toBeTruthy();
		expect(screen.queryByText("其他会话任务")).toBeNull();

		act(() => {
			store.setConversationId("session-2");
			store.beginExecution({
				goal: "另一个活动任务",
				mode: "drive",
				target: "own-window",
				steps: [],
				sessionId: "session-2",
			});
		});
		expect(await screen.findByText("其他会话任务")).toBeTruthy();
		expect(screen.queryByText("当前会话任务")).toBeNull();
		expect(screen.getByText("另一个活动任务")).toBeTruthy();

		// 会话被删除/回到无活动会话：清空活动状态与历史，避免残留旧信息。
		act(() => store.setConversationId(null));
		expect(screen.queryByText("其他会话任务")).toBeNull();
		expect(screen.queryByText("另一个活动任务")).toBeNull();
		expect(screen.queryByText("当前会话任务")).toBeNull();
	});

	it("shows the latest completed execution in the overview when nothing is running", async () => {
		const repository = makeRepository([
			{
				...record("exec-latest", "总结成md"),
				rounds: 3,
				steps: [
					{ text: "打开文档", target: "#1", status: "done", round: 1 },
					{ text: "复制内容", target: "#2", status: "done", round: 2 },
					{ text: "保存文件", target: "#3", status: "failed", round: 3 },
				],
			},
		]);
		setFarsightRepository(repository);
		installRuntime();
		render(<FarsightActivityPanel />);

		expect(await screen.findByText("目标：总结成md")).toBeTruthy();
		expect(screen.getByText(/2\s*\/\s*3/)).toBeTruthy();
		expect(screen.getByText("打开文档")).toBeTruthy();
		expect(screen.getByText("保存文件")).toBeTruthy();
	});

	it("shows dry-run confirm and skip actions for pending steps", async () => {
		const resolveConfirm = vi.fn(async () => null);
		const repository = makeRepository([]);
		setFarsightRepository(repository);
		const store = installRuntime(undefined, {}, { resolveConfirm });
		store.beginExecution({
			goal: "打开计算器",
			mode: "dry-run",
			target: "own-window",
			steps: [{ id: "step-confirm", text: "点击计算器", target: "#1", status: "confirm", round: 1 }],
		});
		render(<FarsightActivityPanel />);
		fireEvent.click(screen.getByRole("button", { name: "执行对话" }));
		expect(document.querySelector('[data-farsight-confirm="step-confirm"]')).not.toBeNull();
		fireEvent.click(document.querySelector('[data-farsight-confirm-accept="step-confirm"]')!);
		expect(resolveConfirm).toHaveBeenCalledWith("step-confirm", true);
		fireEvent.click(document.querySelector('[data-farsight-confirm-skip="step-confirm"]')!);
		expect(resolveConfirm).toHaveBeenCalledWith("step-confirm", false);
	});

	it("filters execution and deliverable records by time range", async () => {
		const old = new Date(Date.now() - 40 * 86_400_000).toISOString();
		const repository = makeRepository([
			{ ...landingRecord("exec-recent", "今天的记录"), startedAt: new Date().toISOString() },
			{ ...landingRecord("exec-8d", "八天前的记录"), startedAt: new Date(Date.now() - 8 * 86_400_000).toISOString() },
			{ ...landingRecord("exec-old", "很久以前的记录"), startedAt: old },
		]);
		setFarsightRepository(repository);
		installRuntime();
		render(<FarsightActivityPanel />);
		fireEvent.click(screen.getByRole("button", { name: "交付成果" }));
		expect(await screen.findByText("今天的记录")).toBeTruthy();
		expect(screen.getByText("八天前的记录")).toBeTruthy();
		expect(screen.getByText("很久以前的记录")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "今天" }));
		expect(screen.queryByText("很久以前的记录")).toBeNull();
		expect(screen.queryByText("八天前的记录")).toBeNull();
		expect(screen.getByText("今天的记录")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "近 7 天" }));
		expect(screen.getByText("今天的记录")).toBeTruthy();
		expect(screen.queryByText("八天前的记录")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "近 30 天" }));
		expect(screen.getByText("八天前的记录")).toBeTruthy();
		expect(screen.queryByText("很久以前的记录")).toBeNull();
	});

	it("localizes internal control targets in the live execution board", async () => {
		const repository = makeRepository([]);
		setFarsightRepository(repository);
		const store = installRuntime();
		store.beginExecution({
			goal: "查看控制目标",
			mode: "drive",
			target: "own-window",
			steps: [
				{ id: "step-1", text: "读取自有窗口", target: "own-window", status: "done", round: 1 },
				{ id: "step-2", text: "读取前台应用", target: "frontmost", status: "failed", note: "需要权限", round: 1 },
			],
		});
		render(<FarsightActivityPanel />);
		fireEvent.click(screen.getByRole("button", { name: "执行对话" }));
		expect(screen.queryByText("own-window")).toBeNull();
		expect(screen.queryByText("frontmost")).toBeNull();
		expect(screen.getAllByText("自有窗口").length).toBeGreaterThan(0);
		expect(screen.getAllByText(/其他应用/).length).toBeGreaterThan(0);
	});

	it("keeps the selected inner tab after the panel remounts instead of jumping back to overview", async () => {
		const repository = makeRepository([landingRecord("exec-kept", "切换后保留的记录")]);
		setFarsightRepository(repository);
		installRuntime();
		const first = render(<FarsightActivityPanel />);
		fireEvent.click(screen.getByRole("button", { name: "交付成果" }));
		expect(await screen.findByText("切换后保留的记录")).toBeTruthy();
		first.unmount();

		render(<FarsightActivityPanel />);
		expect(screen.getByRole("button", { name: "交付成果" }).getAttribute("aria-pressed")).toBe("true");
		expect(await screen.findByText("切换后保留的记录")).toBeTruthy();
	});

	it("keeps board for all executions and landings only for records with deliverables", async () => {
		setFarsightRepository(
			makeRepository([
				{ ...record("exec-stop", "停一下，中止 Agent"), steps: [{ text: "中止 Agent", status: "done" }] },
				landingRecord("exec-file", "保存报告"),
			]),
		);
		installRuntime();
		render(<FarsightActivityPanel />);
		fireEvent.click(screen.getByRole("button", { name: "执行对话" }));
		expect(await screen.findByText("停一下，中止 Agent")).toBeTruthy();
		expect(document.querySelector('[data-farsight-board-record="exec-file"]')).not.toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "交付成果" }));
		expect(await screen.findByText("保存报告")).toBeTruthy();
		expect(screen.queryByText("停一下，中止 Agent")).toBeNull();
		expect(document.querySelectorAll("[data-farsight-landing]").length).toBe(1);
	});

	it("uses a distinct side card hierarchy in split mode", () => {
		setFarsightRepository(makeRepository([landingRecord("exec-split", "分栏记录")]));
		installRuntime();
		const rectSpy = vi
			.spyOn(HTMLElement.prototype, "getBoundingClientRect")
			.mockReturnValue({ width: 1000, height: 600, top: 0, left: 0, right: 1000, bottom: 600, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
		render(<FarsightActivityPanel />);
		expect(document.querySelector('[data-farsight-panel][data-farsight-columns="2"]')).not.toBeNull();
		expect(document.querySelector("[data-farsight-side-card]")).not.toBeNull();
		rectSpy.mockRestore();
	});

	it("keeps model library behind a separate header entry instead of a fourth tab", () => {
		setFarsightRepository(makeRepository([]));
		installRuntime();
		render(<FarsightActivityPanel />);
		expect(screen.queryByRole("button", { name: "模型库" })).not.toBeNull();
		expect(screen.queryByRole("button", { name: "历史" })).toBeNull();
		expect(screen.queryByRole("button", { name: "活动流" })).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "模型库" }));
		expect(screen.getByRole("button", { name: "返回" })).toBeTruthy();
	});

	it("uses host tokens for the flat goal section and shows the latest reply summary while idle", async () => {
		const repository = makeRepository([
			{ ...record("exec-reply", "整理本周计划"), agentReply: "## 本周计划\n- 周一评审" },
		]);
		setFarsightRepository(repository);
		installRuntime();
		render(<FarsightActivityPanel />);

		const replySection = await waitFor(() => {
			const section = document.querySelector("[data-farsight-latest-reply]");
			expect(section).not.toBeNull();
			return section;
		});
		expect(replySection?.textContent).toContain("周一评审");
		const card = document.querySelector("[data-farsight-goal-card]");
		expect(card).not.toBeNull();
		expect(card?.getAttribute("style")).toBeNull();
		expect(card?.className).not.toContain("h-[108px]");
		expect(card?.className).toContain("min-h");
		expect(card?.className).not.toContain("border");
		expect(card?.className).not.toContain("bg-foreground");
		expect(card?.querySelector(".border")).toBeNull();
		expect(screen.getByText("回复产物")).toBeTruthy();
	});

	it("polls permissions slowly, skips hidden documents and refreshes on visibility change", async () => {
		const getPermissionStatus = vi.fn(async () => ({
			supported: true,
			microphone: true,
			accessibility: true,
			screenRecording: true,
		}));
		setFarsightRepository(makeRepository([]));
		installRuntime(getPermissionStatus);
		const intervalSpy = vi.spyOn(window, "setInterval");
		render(<FarsightActivityPanel />);

		await waitFor(() => expect(getPermissionStatus).toHaveBeenCalled());
		const pollCall = intervalSpy.mock.calls.find(([, delay]) => delay === 15_000);
		expect(pollCall).toBeTruthy();
		const poll = pollCall?.[0] as () => void;
		const callsAfterMount = getPermissionStatus.mock.calls.length;
		const setHidden = (value: boolean): void => {
			Object.defineProperty(document, "hidden", { configurable: true, value });
		};
		try {
			setHidden(true);
			act(() => poll());
			expect(getPermissionStatus).toHaveBeenCalledTimes(callsAfterMount);

			setHidden(false);
			await act(async () => {
				poll();
				await Promise.resolve();
			});
			expect(getPermissionStatus).toHaveBeenCalledTimes(callsAfterMount + 1);

			await act(async () => {
				document.dispatchEvent(new Event("visibilitychange"));
				await Promise.resolve();
			});
			expect(getPermissionStatus).toHaveBeenCalledTimes(callsAfterMount + 2);
		} finally {
			Reflect.deleteProperty(document, "hidden");
			intervalSpy.mockRestore();
		}
	});

	it("shows unbound records when no conversation is active", async () => {
		const repository = makeRepository([
			{ ...record("exec-unbound", "新会话未绑定任务"), sessionId: null },
			{ ...record("exec-unbound-2", "未记录会话的任务"), sessionId: undefined },
			record("exec-bound", "旧会话任务"),
		]);
		setFarsightRepository(repository);
		const store = installRuntime();
		render(<FarsightActivityPanel />);
		act(() => store.setConversationId(null));
		fireEvent.click(screen.getByRole("button", { name: "执行对话" }));

		expect(await screen.findByText("新会话未绑定任务")).toBeTruthy();
		expect(screen.getByText("未记录会话的任务")).toBeTruthy();
		expect(screen.queryByText("旧会话任务")).toBeNull();
	});

	it("shows the latest five service events on the board even after the live execution ends", async () => {
		setFarsightRepository(makeRepository([]));
		const store = installRuntime();
		render(<FarsightActivityPanel />);
		act(() => {
			store.beginExecution({ goal: "调用工具", mode: "drive", target: "own-window", steps: [] });
			for (let index = 0; index < 7; index += 1) {
				store.pushEvent({ type: "service", text: `工具审计 ${index}` });
			}
		});
		fireEvent.click(screen.getByRole("button", { name: "执行对话" }));

		expect(document.querySelector("[data-farsight-live-execution]")).not.toBeNull();
		expect(document.querySelectorAll("[data-farsight-board-event]").length).toBe(5);
		expect(screen.getByText("工具审计 6")).toBeTruthy();
		expect(screen.queryByText("工具审计 1")).toBeNull();

		act(() => store.clearActive());
		expect(document.querySelector("[data-farsight-live-execution]")).toBeNull();
		expect(document.querySelectorAll("[data-farsight-board-event]").length).toBe(5);
		expect(screen.getByText("工具审计 6")).toBeTruthy();
	});

	it("shows persisted historical audit events and event counts after store events are gone", async () => {
		const historyRecord: FarsightExecutionRecord = {
			...record("exec-history-events", "查看历史审计"),
			events: [
				{
					id: "hist-evt-1",
					at: "2026-01-01T00:00:01.000Z",
					type: "service",
					text: "历史服务事件",
				},
				{
					id: "hist-evt-2",
					at: "2026-01-01T00:00:02.000Z",
					type: "command",
					via: "planner",
					text: "历史规划指令",
				},
			],
		};
		setFarsightRepository(makeRepository([historyRecord]));
		installRuntime();
		render(<FarsightActivityPanel />);
		fireEvent.click(screen.getByRole("button", { name: "执行对话" }));
		expect(await screen.findByText("历史服务事件")).toBeTruthy();
		expect(
			document.querySelector('[data-farsight-board-history-events="exec-history-events"]'),
		).not.toBeNull();
		expect(document.querySelectorAll("[data-farsight-board-event]").length).toBe(2);
		expect(screen.getByText("历史服务事件")).toBeTruthy();
		expect(screen.getByText("历史规划指令")).toBeTruthy();
		expect(document.querySelector('[data-farsight-board-event-count="2"]')).not.toBeNull();
		expect(screen.getByText("2 事件")).toBeTruthy();
	});

	it("shows the host agent streaming reply in overview and the execution board after the local run finalizes", async () => {
		const repository = makeRepository([
			{ ...record("exec-host-stream", "整理今天的会议记录"), agentReply: "已发给 Agent 执行。" },
		]);
		setFarsightRepository(repository);
		const store = installRuntime();
		store.beginHostReplyStream("exec-host-stream", "session-1");
		store.updateHostReplyText("exec-host-stream", "正在汇总第一段会议纪要");
		render(<FarsightActivityPanel />);

		expect(await screen.findByText("正在汇总第一段会议纪要")).toBeTruthy();
		expect(screen.getByText("等待宿主回复")).toBeTruthy();
		expect(document.querySelector('[data-farsight-streaming-reply="exec-host-stream"]')).not.toBeNull();

		fireEvent.click(screen.getByRole("button", { name: "执行对话" }));
		expect(document.querySelector('[data-farsight-live-reply="exec-host-stream"]')).not.toBeNull();
		expect(screen.getAllByText("整理今天的会议记录").length).toBeGreaterThan(0);

		act(() => store.finishHostReplyStream("exec-host-stream", "会议纪要已汇总完成"));
		await waitFor(() => expect(document.querySelector('[data-farsight-live-reply="exec-host-stream"]')).toBeNull());
	});

	it("does not steal the current tab when listening starts on a non-overview tab", () => {
		setFarsightRepository(makeRepository([]));
		const store = installRuntime();
		render(<FarsightActivityPanel />);
		fireEvent.click(screen.getByRole("button", { name: "执行对话" }));
		expect(screen.getByRole("button", { name: "执行对话" }).getAttribute("aria-pressed")).toBe("true");

		act(() => store.setListening(true));
		expect(screen.getByRole("button", { name: "执行对话" }).getAttribute("aria-pressed")).toBe("true");
		expect(screen.getByRole("button", { name: "顺风耳" }).getAttribute("aria-pressed")).toBe("false");
		expect(document.querySelector("[data-farsight-listening]")).toBeNull();

		act(() => store.setListening(false));
		act(() => store.setListening(true));
		expect(document.querySelector("[data-farsight-listening]")).toBeNull();
	});
});
