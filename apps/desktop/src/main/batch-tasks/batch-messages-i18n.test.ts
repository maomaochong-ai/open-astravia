import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ASTRAVIA_HOME_ENV } from "@astravia/action-rpc";
import type { AssistantMessage } from "@astravia/ai";
import type { RuntimeHost } from "@astravia/runtime-core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// 桌面配置（含语言偏好）、任务状态落盘、产物校验都走真实实现，数据在临时 ASTRAVIA_HOME 里；
// 只替换 Electron 这个进程外边界（会话监控用真实实现，RuntimeHost 是带 subscribe 的桩）。
vi.mock("electron", () => ({ app: { getSystemLocale: () => "en-US", getLocale: () => "en-US" } }));

const HAN = /[\u4e00-\u9fff]/;
const roots: string[] = [];
const previousHome = process.env[ASTRAVIA_HOME_ENV];

type Executor = typeof import("./batch-task-executor.js");
type Templates = typeof import("./notification-templates.js");
type State = typeof import("./batch-task-state.js");
type Project = import("./batch-task-storage.js").BatchProject;
type Task = import("./batch-task-storage.js").BatchTask;

async function load(language: "en" | "zh"): Promise<{
	home: string;
	executor: Executor;
	templates: Templates;
	state: State;
}> {
	const home = mkdtempSync(join(tmpdir(), "astravia-batch-i18n-"));
	roots.push(home);
	writeFileSync(join(home, "desktop-config.json"), JSON.stringify({ language }), "utf8");
	process.env[ASTRAVIA_HOME_ENV] = home;
	vi.resetModules();
	const { initAppLanguage } = await import("../i18n/index.js");
	initAppLanguage();
	return {
		home,
		executor: await import("./batch-task-executor.js"),
		templates: await import("./notification-templates.js"),
		state: await import("./batch-task-state.js"),
	};
}

// 首次 import 要转译整个执行器模块图；每个用例又要 resetModules 重新读取随 ASTRAVIA_HOME 变化的路径，
// 所以先热身一次。logger.ts 在加载时就确定日志目录，热身之前必须先把 ASTRAVIA_HOME 指到临时目录。
beforeAll(async () => {
	const warmupHome = mkdtempSync(join(tmpdir(), "astravia-batch-i18n-warmup-"));
	roots.push(warmupHome);
	process.env[ASTRAVIA_HOME_ENV] = warmupHome;
	await import("../i18n/index.js");
	await import("./batch-task-executor.js");
	await import("./notification-templates.js");
	await import("./batch-task-state.js");
}, 60_000);

afterAll(() => {
	if (previousHome === undefined) delete process.env[ASTRAVIA_HOME_ENV];
	else process.env[ASTRAVIA_HOME_ENV] = previousHome;
	for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function task(id: string, status: Task["status"], extra: Partial<Task> = {}): Task {
	return {
		id,
		name: id,
		cwd: `/tmp/${id}`,
		sourcePath: `/tmp/${id}/source`,
		status,
		createdAt: 1,
		updatedAt: 1,
		...extra,
	};
}

function project(dir: string, tasks: Task[], extra: Partial<Project> = {}): Project {
	return {
		id: dir,
		name: "Reports",
		prompt: "p",
		concurrency: 2,
		executionMode: "full-access",
		tasks,
		createdAt: 1,
		updatedAt: 1,
		...extra,
	};
}

function assistant(stopReason: "stop" | "aborted"): AssistantMessage {
	return {
		role: "assistant",
		content: [{ type: "text", text: "done" }],
		api: "openai-responses",
		provider: "test",
		model: "m",
		usage: {
			input: 1,
			output: 1,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 2,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason,
		timestamp: 1,
	};
}

/** 跑一个子任务到终态，返回 task.failed 事件里的错误文案。 */
async function runToFailure(
	executor: Executor,
	home: string,
	options: { stopReason: "stop" | "aborted"; timeoutMinutes?: number; artifactPatterns?: string[] },
): Promise<string> {
	const dir = join(home, "workspace", "Reports");
	const cwd = join(dir, "t1");
	mkdirSync(cwd, { recursive: true });
	const t = task("t1", "pending", { cwd, sourcePath: join(cwd, "source") });
	const p = project(dir, [t], {
		timeoutMinutes: options.timeoutMinutes,
		artifactPatterns: options.artifactPatterns,
	});
	let finishPrompt: () => void = () => {};
	const runtime = {
		createSession: async () => ({ sessionId: "s1" }),
		getSessionPath: () => join(dir, ".astravia", "sessions", "s1.jsonl"),
		getMessages: () => [assistant(options.stopReason)],
		renameSessionById: async () => {},
		subscribe: () => () => {},
		abort: async () => finishPrompt(),
		prompt: () =>
			options.timeoutMinutes === undefined
				? Promise.resolve()
				: new Promise<void>((resolve) => {
						finishPrompt = resolve;
					}),
	} as unknown as RuntimeHost;
	const failed = new Promise<string>((resolve) => {
		const unsubscribe = executor.subscribeBatchTaskEvents((event) => {
			if (event.type !== "task.failed" || event.taskId !== "t1") return;
			unsubscribe();
			resolve(event.error);
		});
	});
	executor.enqueueRunTask(p, t, runtime);
	return failed;
}

describe("batch task errors follow the app language", () => {
	it("reports a task timeout in English and stores it in the task state", async () => {
		const { home, executor } = await load("en");
		// 0.001 分钟 = 60ms，真实定时器触发超时分支。
		const message = await runToFailure(executor, home, { stopReason: "aborted", timeoutMinutes: 0.001 });

		expect(message).toBe("Task timed out (not finished within 0 minutes)");
		expect(message).not.toMatch(HAN);
	});

	it("reports missing artifacts in English", async () => {
		const { home, executor } = await load("en");
		const message = await runToFailure(executor, home, { stopReason: "stop", artifactPatterns: ["*.md", "*.csv"] });

		expect(message).toBe("Missing artifacts: *.md, *.csv");
	});

	it("keeps the Chinese wording when the app language is Chinese", async () => {
		const { home, executor } = await load("zh");
		const message = await runToFailure(executor, home, { stopReason: "stop", artifactPatterns: ["*.md"] });

		expect(message).toBe("产物缺失: *.md");
	});

	it("marks tasks left running by a crash with an English reason", async () => {
		const { home, state } = await load("en");
		const dir = join(home, "workspace", "Reports");
		mkdirSync(join(dir, ".astravia"), { recursive: true });
		writeFileSync(
			join(dir, ".astravia", "meta.json"),
			JSON.stringify({ type: "batch", prompt: "p", concurrency: 1, items: [], createdAt: 1, updatedAt: 1 }),
		);
		writeFileSync(
			join(dir, ".astravia", "task-states.json"),
			JSON.stringify({ t1: { taskId: "t1", status: "running", lastModified: 1 } }),
		);

		await state.recoverRunningTasks();

		const recovered = await state.getTaskState(dir, "t1");
		expect(recovered?.status).toBe("failed");
		expect(recovered?.error).toBe("The app exited unexpectedly");
	});
});

describe("batch webhook messages follow the app language", () => {
	const finishedAt = new Date(2026, 6, 31, 12, 0, 0).getTime();
	const tasks = [task("a", "completed"), task("b", "failed", { error: "boom\nline" }), task("c", "pending")];

	it("renders the per-task message in English", async () => {
		const { templates } = await load("en");
		const message = templates.buildTaskFinishedMessage({
			project: project("/p", tasks),
			task: tasks[1],
			outcome: { kind: "artifact-missing", missing: ["a.md", "b.md"] },
			startedAt: finishedAt - (3 * 60 + 42) * 1000,
			finishedAt,
			modelKey: "prov/model",
		});

		expect(message.title).toBe("[Reports] ❌ Subtask failed");
		expect(message.level).toBe("error");
		expect(message.text).toBe(
			[
				"**Subtask**: `****`",
				"**Result**: ❌ Artifacts missing",
				"**Error**: Missing artifacts: a.md, b.md",
				"**Duration**: 3 min 42 s",
				"**Model**: `prov/model`",
				"",
				"---",
				"",
				"**Progress** `█████████████░░░░░░░` 2 / 3 (67%)",
				"",
				"- ✅ Succeeded: **1**",
				"- ❌ Failed: **1**",
				"- 🔄 Running: **0**",
				"- ⏳ Pending: **1**",
				"",
				"**Running**: **0**",
				"**Queued**: 1",
				"",
				"---",
				"",
				"📁 Project: Reports",
				"🕒 Finished at: 2026-07-31 12:00:00",
			].join("\n"),
		);
		expect(message.text).not.toMatch(HAN);
		expect(message.title).not.toMatch(HAN);
	});

	it("renders success, timeout and generic failure variants in English", async () => {
		const { templates } = await load("en");
		const base = {
			project: project("/p", tasks),
			task: tasks[0],
			startedAt: undefined,
			finishedAt,
			modelKey: undefined,
		};

		const ok = templates.buildTaskFinishedMessage({ ...base, outcome: { kind: "completed" } });
		expect(ok.title).toBe("[Reports] ✅ Subtask completed");
		expect(ok.text).toContain("**Result**: ✅ Succeeded");

		const timeout = templates.buildTaskFinishedMessage({ ...base, outcome: { kind: "timeout" } });
		expect(timeout.text).toContain("**Result**: ⏰ Timed out");
		expect(timeout.text).toContain("**Error**: Task timed out (not finished within 60 minutes)");

		const failed = templates.buildTaskFinishedMessage({ ...base, outcome: { kind: "failed", error: "a\n b" } });
		expect(failed.text).toContain("**Error**: a b");
		expect(failed.text).toContain("**Duration**: —");

		for (const message of [ok, timeout, failed]) expect(`${message.title}\n${message.text}`).not.toMatch(HAN);
	});

	it("reports the project's own timeout instead of a fixed hour", async () => {
		const { templates } = await load("en");

		const message = templates.buildTaskFinishedMessage({
			project: project("/p", tasks, { timeoutMinutes: 5 }),
			task: tasks[0],
			outcome: { kind: "timeout" },
			startedAt: undefined,
			finishedAt,
			modelKey: undefined,
		});

		expect(message.text).toContain("**Error**: Task timed out (not finished within 5 minutes)");
	});

	it("renders the project summary in English", async () => {
		const { templates } = await load("en");
		const many = Array.from({ length: 12 }, (_, i) => task(`f${i}`, "failed", { error: `e${i}` }));
		const message = templates.buildProjectSummaryMessage({
			project: project("/p", [task("ok", "completed", { updatedAt: 1000 * 60 * 90 }), ...many]),
			finishedAt,
		});

		expect(message.title).toBe("⚠️ Reports finished (1 succeeded / 12 failed)");
		expect(message.level).toBe("warn");
		expect(message.text).toContain("⚠️ **Batch project finished**");
		expect(message.text).toContain("- ✅ Succeeded: **1**\n- ❌ Failed: **12**\n- Total: **13**");
		expect(message.text).toContain("**Concurrency**: 2");
		expect(message.text).toContain("**Failures**:\n- `****`: e0");
		expect(message.text).toContain("- ... 2 more");
		expect(message.text).toContain("📁 Project: Reports");
		expect(`${message.title}\n${message.text}`).not.toMatch(HAN);
	});

	it("formats hour-long durations in English", async () => {
		const { templates } = await load("en");
		const render = (ms: number) =>
			templates.buildTaskFinishedMessage({
				project: project("/p", tasks),
				task: tasks[0],
				outcome: { kind: "completed" },
				startedAt: finishedAt - ms,
				finishedAt,
				modelKey: undefined,
			}).text;

		expect(render(42_000)).toContain("**Duration**: 42 s");
		expect(render(5 * 60_000)).toContain("**Duration**: 5 min");
		expect(render((60 + 24) * 60_000)).toContain("**Duration**: 1 h 24 min");
		expect(render(2 * 3600_000)).toContain("**Duration**: 2 h");
	});

	it("keeps the Chinese wording when the app language is Chinese", async () => {
		const { templates } = await load("zh");
		const message = templates.buildTaskFinishedMessage({
			project: project("/p", tasks),
			task: tasks[1],
			outcome: { kind: "timeout" },
			startedAt: finishedAt - (3 * 60 + 42) * 1000,
			finishedAt,
			modelKey: undefined,
		});

		expect(message.title).toBe("[Reports] ❌ 子任务失败");
		expect(message.text).toContain("**结果**：⏰ 超时");
		expect(message.text).toContain("**错误**：任务超时（60 分钟未完成）");
		expect(message.text).toContain("**耗时**：3 分 42 秒");
		expect(message.text).toContain("- ✅ 成功：**1**");
		expect(message.text).toContain("**正在运行**：**0** 个");
		expect(message.text).toContain("🕒 完成于：2026-07-31 12:00:00");
	});
});
