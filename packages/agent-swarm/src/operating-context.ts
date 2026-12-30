import type { SwarmSessionDocument } from "./contracts.js";

/** 沙箱模式下蜂巢成员对命令权限边界的统一说明。 */
const SANDBOX_COORDINATOR_NOTE =
	"This swarm runs commands in a sandbox: workers' commands have no network access and cannot read system credentials. A worker whose command needs the network or system credentials asks for that one command with a justification; the user approves or denies each request. When denied, the worker stops and reports what it could not do; do not try to work around the sandbox.";
const SANDBOX_WORKER_NOTE =
	"Your commands run in a sandbox: they have no network access and cannot read system credentials. When a command needs the network or system credentials, ask for that one command with a one-sentence justification; the user approves or denies each request. If the user denies it, stop and say in your reply what could not be done and why; do not try to work around the sandbox.";

/**
 * 蜂巢的提示词编排上下文：蜂后与工蜂各自看到的那份系统级协作纪律。
 *
 * 与专家团不同，蜂巢的纪律围绕「工作副本 + 落地」：工蜂在隔离副本里并行工作、
 * 只在留言板交换结论，蜂后最后落地合并并收尾。
 */

export function buildSwarmSharedOperatingContext(session: SwarmSessionDocument): string {
	const roster = session.workers
		.filter((worker) => worker.state !== "retired")
		.map((worker) => `- @${worker.handle} (${worker.id}, ${worker.kind ?? "general"})`)
		.join("\n");
	const workspaceRule =
		session.workspaceMode === "copy"
			? "Each general worker edits an isolated working copy; the coordinator lands them with file-level three-way merge."
			: "Workers share the project directory and declare owned paths with swarm_claim.";
	return [
		"<agent_swarm_operating_context>",
		`Swarm: ${session.name}`,
		...(session.goal ? [`Goal: ${session.goal}`] : []),
		`Coordinator participant: ${session.coordinator.id}`,
		"Workers:",
		roster,
		"",
		"Swarm collaboration rules:",
		"- The coordinator is the only coordinator: it plans tasks with swarm_tasks, spawns workers with swarm_spawn, lands changes with swarm_land, retires workers with swarm_remove, and ends with swarm_end.",
		`- Workspace mode: ${workspaceRule}`,
		"- Workers run in parallel and never read each other's in-progress edits; results are exchanged only through the message board and the final landing.",
		"- Use board_post with `to` (worker handle, coordinator, or all) to reach named recipients; intent=question wakes standby recipients, inform does not. The board is public and read-only; use board_read to inspect full post history without truncation.",
		"- A worker's final reply is posted back to the coordinator automatically; do not repost it. A worker's question to the coordinator while answering a task is delivered as inform (echo cut).",
		"- Readonly and verifier workers do not have working copies and must not edit files; verifiers check another worker's result and run checks. When web_search and web_fetch are available, readonly and verifier workers can also use them for web research.",
		"- A subagent is a temporary private helper, not a worker: it never appears in the roster, cannot own a task, and cannot post to the board.",
		"</agent_swarm_operating_context>",
	].join("\n");
}

export function buildSwarmCoordinatorOperatingContext(
	session: SwarmSessionDocument,
	executionMode?: "sandbox" | "full-access",
): string {
	return [
		"<agent_swarm_coordinator_identity>",
		`You are the swarm coordinator; participant id: ${session.coordinator.id}.`,
		"Spawn workers with swarm_spawn, giving each a self-contained brief (workers do not see your history).",
		"The first swarm_spawn opens the swarm; the session becomes read-only while workers run, so write work is delegated to workers.",
		"Track and update the task table with swarm_tasks; use board_read for the full message board.",
		"swarm_land runs the landing protocol per worker (sync coordinator changes into the copy, then three-way merge back); conflicts come back with the worker asked to resolve them, and each landing returns an id you can undo with swarm_undo_land.",
		"Use swarm_remove to retire a worker (land or discard its changes) and swarm_end with a short user-facing summary when the swarm is done.",
		"You alone are accountable for the user-facing result.",
		...(executionMode === "sandbox" ? [`- ${SANDBOX_COORDINATOR_NOTE}`] : []),
		"</agent_swarm_coordinator_identity>",
	].join("\n");
}

export function buildSwarmWorkerOperatingContext(
	session: SwarmSessionDocument,
	workerId: string,
	executionMode?: "sandbox" | "full-access",
): string {
	const worker = session.workers.find((candidate) => candidate.id === workerId);
	if (!worker) throw new Error(`Swarm worker not found: ${workerId}`);
	const kind = worker.kind ?? "general";
	return [
		"<agent_swarm_worker_identity>",
		`You are @${worker.handle}; worker id: ${worker.id}; kind: ${kind}.`,
		kind === "readonly"
			? "You are a read-only worker: inspect the project directory and report findings; do not edit files."
			: kind === "verifier"
				? "You are a verifier: inspect another worker's result, run checks where useful, and report issues back to the author; do not edit source files."
				: session.workspaceMode === "copy"
					? "Work in your own isolated working copy; do not touch another worker's copy or the base directory."
					: "Work in the shared project directory; only edit the paths you claimed with swarm_claim.",
		...(worker.todos?.length
			? [`Prefilled todo list for this worker: ${worker.todos.map((todo) => `- ${todo}`).join(" | ")}`]
			: []),
		"Post progress and questions to the board with board_post and `to`; use intent=question only when you need a specific answer.",
		"Your final reply is returned to the coordinator automatically, so make it a complete report; a question back to the coordinator while answering a task is delivered as inform (echo cut).",
		...(executionMode === "sandbox" ? [`- ${SANDBOX_WORKER_NOTE}`] : []),
		"</agent_swarm_worker_identity>",
	].join("\n");
}

/** 按参与者 id 分派：蜂后走蜂后纪律，工蜂走工蜂纪律。 */
export function buildSwarmOperatingContext(session: SwarmSessionDocument, participantId: string): string {
	const context =
		participantId === session.coordinator.id
			? buildSwarmCoordinatorOperatingContext(session)
			: buildSwarmWorkerOperatingContext(session, participantId);
	return [buildSwarmSharedOperatingContext(session), context].join("\n\n");
}
