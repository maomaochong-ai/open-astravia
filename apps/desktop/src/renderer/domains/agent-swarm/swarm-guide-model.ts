import {
	SWARM_COORDINATOR_ID,
	type SwarmPostView,
	type SwarmTaskView,
	type SwarmViewModel,
	type SwarmWorkerStatus,
	type SwarmWorkerView,
} from "@astravia-org/theme-ui/swarm";

type SwarmT = (key: string, options?: Record<string, unknown>) => string;

/** 讲解的五步，顺序即播放顺序。 */
export const SWARM_GUIDE_STEPS = ["plan", "work", "merge", "report", "fit"] as const;
export type SwarmGuideStep = (typeof SWARM_GUIDE_STEPS)[number];

/** 示例里的工蜂，顺序决定颜色和蜂巢里的位置；分工与文档站「蜂巢协作」的例子一致。 */
const WORKERS = [
	{ name: "research", kind: "readonly" },
	{ name: "page", kind: "general" },
	{ name: "server", kind: "general" },
	{ name: "checker", kind: "verifier" },
] as const;

/** 边做边聊那一步依次出现的留言。 */
const POSTS = [
	{ key: "ask", from: SWARM_COORDINATOR_ID, to: ["research"], intent: "question" },
	{ key: "found", from: "research", to: [SWARM_COORDINATOR_ID], intent: "reply" },
	{ key: "date", from: "page", to: ["server"], intent: "question" },
	{ key: "format", from: "server", to: ["page"], intent: "reply" },
] as const;
export const SWARM_GUIDE_POST_COUNT = POSTS.length;

/** 合回那一步：两只工蜂各自副本里改好的文件。 */
export const SWARM_GUIDE_COPIES = [
	{ worker: "page", colorIndex: 1, files: ["booking.html", "booking.css"] },
	{ worker: "server", colorIndex: 2, files: ["bookings.js", "email.js"] },
] as const;
export type SwarmGuideCopyWorker = (typeof SWARM_GUIDE_COPIES)[number]["worker"];

/** 「该不该用」那一步的例子。 */
export const SWARM_GUIDE_EXAMPLES = [
	{ key: "typo", swarm: false },
	{ key: "compare", swarm: true },
	{ key: "pages", swarm: true },
	{ key: "chain", swarm: false },
] as const;
export type SwarmGuideExample = (typeof SWARM_GUIDE_EXAMPLES)[number]["key"];

/** 刚派出去：前三只已经开工，核实者等它们做完。 */
const PLAN_STATUS: readonly SwarmWorkerStatus[] = [
	{ kind: "working" },
	{ kind: "working" },
	{ kind: "working" },
	{ kind: "idle" },
];
const WORKING_STATUS: readonly SwarmWorkerStatus[] = [
	{ kind: "idle" },
	{ kind: "working" },
	{ kind: "working" },
	{ kind: "idle" },
];
const WORKING_TODO = [{ done: 3, total: 3 }, { done: 2, total: 4 }, { done: 1, total: 3 }, null] as const;

/** 用真实的蜂群视图模型演示，讲解里看到的就是之后会用到的界面。`postCount` 是已出现的留言数。 */
export function swarmGuideModel(translate: unknown, step: "plan" | "work" | "report", postCount = 0): SwarmViewModel {
	const t = translate as SwarmT;
	const ended = step === "report";
	const workers = WORKERS.map(({ name, kind }, index): SwarmWorkerView => {
		const title = t(`guide.tasks.${name}`);
		return {
			id: name,
			name,
			kind,
			dispatchIndex: index,
			status: ended ? { kind: "retired" } : step === "plan" ? PLAN_STATUS[index] : WORKING_STATUS[index],
			todo: step === "work" ? WORKING_TODO[index] : null,
			todos: [],
			title,
			brief: null,
			costUsd: 0.03,
			unlandedFiles: 0,
			hasSession: false,
		};
	});
	const posts = POSTS.slice(0, postCount).map(
		(post, index): SwarmPostView => ({
			kind: "message",
			seq: index + 1,
			from: post.from,
			to: post.to,
			intent: post.intent,
			text: t(`guide.posts.${post.key}`),
		}),
	);
	const latest = POSTS[postCount - 1];
	return {
		coordinator: { state: step === "plan" ? "thinking" : "standby" },
		goal: t("guide.goal"),
		tasks: WORKERS.map(
			({ name }, index): SwarmTaskView => ({
				id: index + 1,
				title: t(`guide.tasks.${name}`),
				worker: name,
				status: ended ? "done" : PLAN_STATUS[index]?.kind === "working" ? "in_progress" : "pending",
			}),
		),
		workers,
		paused: false,
		ended,
		totalCostUsd: 0.12,
		excludesExternalCost: false,
		posts,
		callouts: latest?.intent === "question" ? [{ from: latest.from, to: latest.to[0], intent: "question" }] : [],
	};
}
