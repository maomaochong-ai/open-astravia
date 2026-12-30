/** 蜂巢模式的渲染压测页，由 swarm-render.bench.mjs 构建并驱动；数据全部是合成的。 */
import {
	AGENT_SWARM_SCHEMA_VERSION,
	type SwarmBoardPost,
	type SwarmLandingRecord,
	type SwarmSessionDocument,
	type SwarmTask,
	type SwarmWorker,
	type SwarmWorkerKind,
	type SwarmWorkerTodo,
} from "@astravia/agent-swarm";
import type { SwarmPanelMode } from "@astravia-org/theme-ui/swarm";
import { ActivityPanel } from "@domains/activity-panel/components/ActivityPanel";
import { SessionConversation } from "@domains/conversation/session-conversation/SessionConversation";
import { bindConversationFeed, dispatchConversationFeed } from "@domains/conversation/services/conversation-feed-store";
import { PluginMarkdownProvider } from "@domains/plugins/components/PluginMarkdownProvider";
import { swarmPanelModeAtom } from "@domains/agent-swarm/swarm-panel-state";
import {
	createConversationAgentMessage,
	createConversationUserMessage,
	type ContentBlock,
} from "@shared/conversation";
import { ensureI18nReady, i18n, initI18n } from "@shared/i18n";
import { installLiveAnimations } from "@shared/lib/live-animations";
import type { ActivityTabKey } from "@shared/lib/project-profile";
import {
	activeSessionAtom,
	activityPanelOpenAtom,
	activityPanelTabByProjectAtom,
	type ChatConversationItem,
	todoItemsBySessionAtom,
} from "@shared/store/atoms";
import { createActivityWorkspace, type ActivityWorkspace } from "@shared/workspace/activity-workspace";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { getDefaultStore } from "jotai";
import { Profiler, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import "../src/renderer/styles.css";

const CWD = "/project";
const RUNTIME = "runtime-1";
const SWARM_ID = "swarm-1";
const COORDINATOR_ID = "coordinator:1";
export const SESSION = "/history/swarm.jsonl";
const WORKERS = 8;
export const WORKSPACE: ActivityWorkspace = createActivityWorkspace(CWD, CWD, [RUNTIME]);
const TABS = ["todo", "swarm"] as const;
const BASE_TIME = 1_700_000_000_000;
const store = getDefaultStore();

const PROSE =
	"已经核对 `src/net/client.ts` 与 `src/net/retry.ts`：重试只覆盖**幂等请求**，超时由外层取消。The remaining work is limited to the tests, see [the notes](https://example.com/notes).\n\n";
const LIST = "- 新增 `readBoardPage` 的分页读取\n- 修正 `lastPostSeq` 的边界\n- 补上三条回归用例\n\n";
const CODE =
	"```ts\nexport function next(seq: number, posts: readonly Post[]): Post | undefined {\n\treturn posts.find((post) => post.seq > seq);\n}\n```\n\n";
const TABLE =
	"| 文件 | 改动 | 结果 |\n| --- | --- | --- |\n| `a.ts` | 分页 | 通过 |\n| `b.ts` | 重试 | 通过 |\n\n";

const NAMES = ["api", "ui", "docs", "tests", "store", "review", "perf", "i18n"];
const postText = (index: number) => PROSE + LIST + (index % 3 === 0 ? CODE : "") + (index % 4 === 0 ? TABLE + PROSE : "");

function post(seq: number): SwarmBoardPost {
	const workerIndex = seq % WORKERS;
	const name = NAMES[workerIndex] as string;
	const timestamp = BASE_TIME + seq * 1000;
	if (seq % 7 === 0) {
		return {
			id: `post-${seq}`,
			seq,
			authorWorkerId: COORDINATOR_ID,
			text: `@${name} 的改动已落地`,
			intent: "inform",
			to: [name],
			source: "system",
			system: { kind: "landed", worker: name, files: 2, verdict: "verified" },
			timestamp,
		};
	}
	const fromCoordinator = seq % 2 === 0;
	return {
		id: `post-${seq}`,
		seq,
		authorWorkerId: fromCoordinator ? COORDINATOR_ID : `worker-${workerIndex}`,
		text: postText(seq),
		intent: "inform",
		to: fromCoordinator ? [name] : ["coordinator"],
		source: "model",
		timestamp,
	};
}

function workerAt(index: number, tick: number, working: boolean): SwarmWorker {
	const name = NAMES[index] as string;
	const kind: SwarmWorkerKind = index === 5 ? "verifier" : "general";
	const done = tick % 5;
	const todos: SwarmWorkerTodo[] = Array.from({ length: 5 }, (_, item) => ({
		content: `处理第 ${item + 1} 项`,
		status: item < done ? "done" : item === done ? "in_progress" : "pending",
	}));
	return {
		id: `worker-${index}`,
		handle: name,
		sessionId: `worker-session-${index}`,
		kind,
		title: `迁移 ${name}`,
		state: working ? "running" : "idle",
		todosProgress: todos,
	};
}

/** 与内核一致：每次推送都是整份全新的文档。 */
function documentAt(tick: number, lastPostSeq: number, working = true): SwarmSessionDocument {
	const now = BASE_TIME + tick * 1000;
	const workers = Array.from({ length: WORKERS }, (_, index) => workerAt(index, tick, working));
	const tasks: SwarmTask[] = Array.from({ length: 10 }, (_, index): SwarmTask => ({
		id: `task-${index + 1}`,
		title: `迁移第 ${index + 1} 个读取入口并补上测试`,
		objective: `迁移第 ${index + 1} 个读取入口并补上测试`,
		assignedWorkerId: `worker-${index % WORKERS}`,
		state: index < 3 ? "completed" : "running",
		createdAt: BASE_TIME,
		updatedAt: now,
	}));
	const board: SwarmBoardPost[] = Array.from({ length: lastPostSeq }, (_, index) => post(index + 1));
	const landings: SwarmLandingRecord[] = Array.from({ length: 8 }, (_, index): SwarmLandingRecord => ({
		id: `l${index}`,
		workerId: `worker-${index % WORKERS}`,
		files: ["src/a.ts", "src/b.ts", "src/c.ts"],
		status: "landed",
		verified: true,
		verdictOutdated: false,
		at: BASE_TIME + index * 60_000,
	}));
	return {
		schemaVersion: AGENT_SWARM_SCHEMA_VERSION,
		id: SWARM_ID,
		name: "Swarm",
		goal: "把会话存储迁移到新的分页接口，并保持旧会话可读",
		cwd: CWD,
		workspaceMode: "copy",
		status: "running",
		coordinator: { id: COORDINATOR_ID, sessionId: RUNTIME },
		workers,
		tasks,
		board,
		landings,
		createdAt: BASE_TIME,
		updatedAt: now,
	};
}

function turn(index: number): ChatConversationItem[] {
	return [
		createConversationUserMessage({ id: `u${index}`, entryId: `u${index}`, text: `继续处理第 ${index} 步` }),
		createConversationAgentMessage({
			id: `a${index}`,
			entryId: `a${index}`,
			turnId: `t${index}`,
			phase: "completed",
			startedAt: BASE_TIME + index * 1000,
			endedAt: BASE_TIME + index * 1000 + 500,
			blocks: [
				...Array.from(
					{ length: 6 },
					(_, call): ContentBlock => ({
						type: "tool_call",
						toolCallId: `c${index}-${call}`,
						toolName: call % 2 ? "bash" : "read",
						args: call % 2 ? { command: "bun run test" } : { path: `src/file-${call}.ts` },
						status: "success",
						result: "ok\n".repeat(40),
					}),
				),
				{ type: "text", id: `x${index}`, text: PROSE + LIST + CODE + TABLE + PROSE },
			],
		}),
	];
}

const listeners = new Map<string, Set<(session: SwarmSessionDocument) => void>>();
let current = documentAt(0, 0, true);
let tick = 0;
let seq = 30;
let swarmEnabled = true;
const commits: number[] = [];
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));

const agentSwarm = {
	findByCoordinator: async (sessionId: string): Promise<SwarmSessionDocument | null> =>
		swarmEnabled && sessionId === RUNTIME ? current : null,
	subscribe: async (
		id: string,
		handler: (session: SwarmSessionDocument) => void,
	): Promise<() => void> => {
		if (id !== SWARM_ID) return () => {};
		const handlers = listeners.get(id) ?? new Set<(session: SwarmSessionDocument) => void>();
		listeners.set(id, handlers);
		handlers.add(handler);
		return () => {
			handlers.delete(handler);
		};
	},
	listEarlier: async (): Promise<readonly SwarmSessionDocument[]> => [],
	resolveWorkerRecordPath: async (): Promise<string | null> => null,
};

function installSwarmHost(): void {
	const base: Window["astravia"] | undefined = window.astravia;
	if (!base) return;
	const wrapped = new Proxy(base, {
		get(target, property, receiver) {
			if (property === "agentSwarm") return agentSwarm;
			return Reflect.get(target, property, receiver);
		},
	});
	Object.defineProperty(window, "astravia", { configurable: true, writable: true, value: wrapped });
}
installSwarmHost();

function publish(document: SwarmSessionDocument): void {
	current = document;
	for (const handler of listeners.get(SWARM_ID) ?? []) handler(document);
}

export function setTab(tab: string): void {
	if (tab !== "swarm" && tab !== "todo") return;
	const key: ActivityTabKey = tab;
	store.set(activityPanelTabByProjectAtom, (previous) => {
		const next = new Map(previous);
		next.set(WORKSPACE.id, key);
		return next;
	});
}

export function setMode(mode: SwarmPanelMode): void {
	store.set(swarmPanelModeAtom, mode);
}

export function pushView(working = true): void {
	tick += 1;
	publish(documentAt(tick, seq, working));
}

export function pushPost(): void {
	seq += 1;
	tick += 1;
	publish(documentAt(tick, seq, true));
}

function Page(): ReactNode {
	return (
		<I18nextProvider i18n={i18n}>
			<PluginMarkdownProvider>
				<div className="flex h-screen w-screen bg-background text-foreground">
					<main className="flex min-w-0 flex-1 flex-col">
						<Profiler id="conversation" onRender={(_id, _phase, duration) => commits.push(duration)}>
							<SessionConversation sessionId={SESSION} workspace={WORKSPACE} />
						</Profiler>
					</main>
					<Profiler id="panel" onRender={(_id, _phase, duration) => commits.push(duration)}>
						<ActivityPanel workspace={WORKSPACE} enablePluginTabs={false} enabledBuiltinTabs={TABS} />
					</Profiler>
				</div>
			</PluginMarkdownProvider>
		</I18nextProvider>
	);
}

export async function mount({ swarm }: { swarm: boolean }, component: () => ReactNode = Page): Promise<void> {
	swarmEnabled = swarm;
	if (swarm) current = documentAt(tick, seq, true);
	document.documentElement.dataset.platform = "mac";
	await ensureI18nReady();
	initI18n();
	installLiveAnimations();
	store.set(activityPanelOpenAtom, true);
	store.set(
		todoItemsBySessionAtom,
		new Map([[RUNTIME, [{ id: 1, content: "todo", status: "pending" }]]]),
	);
	setTab(swarm ? "swarm" : "todo");
	bindConversationFeed(RUNTIME, store);
	store.set(activeSessionAtom, { cwd: CWD, sessionPath: SESSION, runtimeId: RUNTIME });
	const items = Array.from({ length: 40 }, (_, index) => turn(index)).flat();
	dispatchConversationFeed({ type: "feed.attached", runtimeId: RUNTIME, items, revision: 1 }, store);
	if (swarm) {
		publish(documentAt(tick, seq, true));
	}
	const host = document.createElement("div");
	document.body.append(host);
	const router = createRouter({
		routeTree: createRootRoute({ component }),
		history: createMemoryHistory(),
	});
	createRoot(host).render(<RouterProvider router={router} />);
	await wait(2500);
	if (!document.querySelector("[data-message-viewport]")) throw new Error("conversation did not render");
	if (swarm && !document.querySelector("[data-swarm-panel]")) throw new Error("swarm panel did not render");
}

/** 跑一段固定时长的场景：可选滚动会话、可选按间隔推送视图与留言。 */
export async function run(options: { ms: number; scroll: boolean; viewEvery?: number; postEvery?: number }) {
	const scroller = document.querySelector<HTMLElement>("[data-virtuoso-scroller]");
	if (!scroller) throw new Error("no scroller");
	commits.length = 0;
	const timers = [
		options.viewEvery ? setInterval(() => pushView(), options.viewEvery) : 0,
		options.postEvery ? setInterval(() => pushPost(), options.postEvery) : 0,
	];
	const gaps: number[] = [];
	const start = performance.now();
	let last = start;
	if (options.scroll) {
		// 停在底部时会话会跟随底部；像用户一样先往上滚一下，解除跟随。
		scroller.dispatchEvent(new WheelEvent("wheel", { deltaY: -120, bubbles: true }));
		let direction = -1;
		let travelled = 0;
		while (last - start < options.ms) {
			const now = await frame();
			gaps.push(now - last);
			last = now;
			// 在靠近底部的 6000px 里来回滚，蜂群卡片会反复进出视口。
			const max = scroller.scrollHeight - scroller.clientHeight;
			if (scroller.scrollTop <= max - 6000) direction = 1;
			else if (scroller.scrollTop >= max - 1) direction = -1;
			const from = scroller.scrollTop;
			scroller.scrollTop += direction * 60;
			travelled += Math.abs(scroller.scrollTop - from);
		}
		if (travelled < 3000) throw new Error(`conversation barely scrolled: ${travelled}px`);
	} else await wait(options.ms);
	for (const timer of timers) clearInterval(timer);
	gaps.sort((a, b) => a - b);
	return {
		p95: gaps[Math.floor(gaps.length * 0.95)] ?? 0,
		max: gaps.at(-1) ?? 0,
		commits: commits.length,
		commitMs: commits.reduce((sum, value) => sum + value, 0),
	};
}

function setModeValue(value: string): void {
	if (value === "overview" || value === "board" || value === "hive" || value === "landings") {
		setMode(value);
	}
}

/** 点一下到新内容画出来的时间：两帧之后记时。 */
export async function interact(kind: "mode" | "tab", from: string, to: string): Promise<number> {
	const set: (value: string) => void = kind === "mode" ? setModeValue : setTab;
	set(from);
	await wait(400);
	const start = performance.now();
	set(to);
	await frame();
	await new Promise<void>((resolve) => {
		const channel = new MessageChannel();
		channel.port1.onmessage = () => resolve();
		requestAnimationFrame(() => channel.port2.postMessage(0));
	});
	const elapsed = performance.now() - start;
	await wait(200);
	return elapsed;
}
