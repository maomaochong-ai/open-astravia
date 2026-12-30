// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { describe, expect, it } from "vitest";
import {
	createSubagentsPublisher,
	type SubagentTask,
	subagentsForSessionAtom,
	useSessionSubagents,
	useSubagentsBySession,
} from "./subagents-atoms";

function task(id: string, status: SubagentTask["status"] = "running"): SubagentTask {
	return { id, taskName: id, path: `/root/${id}`, agentType: "workflow", status, task: id, parentSessionId: "p", startedAt: 1, generation: 1 };
}

/** 记下每个视图渲染了几次，以及它当前显示的子代理。 */
function renders() {
	const counts: Record<string, number> = {};
	function SessionView({ sessionId }: { sessionId: string }) {
		counts[sessionId] = (counts[sessionId] ?? 0) + 1;
		const tasks = useSessionSubagents(sessionId);
		return <output aria-label={sessionId}>{tasks.map((item) => `${item.id}:${item.status}`).join(",")}</output>;
	}
	function TeamView({ sessionIds }: { sessionIds: string[] }) {
		counts.team = (counts.team ?? 0) + 1;
		const bySession = useSubagentsBySession(sessionIds);
		return <output aria-label="team">{[...bySession.values()].flat().length}</output>;
	}
	return { counts, SessionView, TeamView };
}

/** 手动推进的「下一帧」。 */
function manualFrames() {
	const queued: Array<() => void> = [];
	return {
		schedule: (flush: () => void) => queued.push(flush),
		next: () => {
			for (const flush of queued.splice(0)) flush();
		},
	};
}

describe("subagents by session", () => {
	it("re-renders only the views of the session whose subagents changed", () => {
		const store = createStore();
		const frames = manualFrames();
		const publish = createSubagentsPublisher(store, frames.schedule);
		const { counts, SessionView, TeamView } = renders();
		render(
			<Provider store={store}>
				<SessionView sessionId="session-a" />
				<SessionView sessionId="session-b" />
				<TeamView sessionIds={["session-a", "session-c"]} />
			</Provider>,
		);
		const before = { ...counts };

		act(() => {
			publish("session-b", [task("worker-1")]);
			frames.next();
		});

		expect(screen.getByLabelText("session-b").textContent).toBe("worker-1:running");
		expect(counts["session-b"]).toBe((before["session-b"] ?? 0) + 1);
		expect(counts["session-a"]).toBe(before["session-a"]);
		expect(counts.team).toBe(before.team);

		act(() => {
			publish("session-c", [task("worker-2"), task("worker-3")]);
			frames.next();
		});
		expect(screen.getByLabelText("team").textContent).toBe("2");
		expect(counts["session-a"]).toBe(before["session-a"]);
	});

	it("applies a burst of snapshots in one frame, keeping the latest per session", () => {
		const store = createStore();
		const frames = manualFrames();
		const publish = createSubagentsPublisher(store, frames.schedule);
		const { counts, SessionView } = renders();
		render(
			<Provider store={store}>
				<SessionView sessionId="session-a" />
			</Provider>,
		);
		const before = counts["session-a"] ?? 0;

		act(() => {
			publish("session-a", [task("worker-1", "queued")]);
			publish("session-a", [task("worker-1", "running")]);
			publish("session-b", [task("worker-9")]);
			publish("session-a", [task("worker-1", "completed")]);
		});
		expect(screen.getByLabelText("session-a").textContent).toBe("");

		act(() => frames.next());

		expect(screen.getByLabelText("session-a").textContent).toBe("worker-1:completed");
		expect(counts["session-a"]).toBe(before + 1);
		expect(store.get(subagentsForSessionAtom("session-b"))).toEqual([task("worker-9")]);
	});

	it("clears a session when its last subagent is gone", () => {
		const store = createStore();
		const frames = manualFrames();
		const publish = createSubagentsPublisher(store, frames.schedule);
		publish("session-a", [task("worker-1")]);
		frames.next();

		publish("session-a", []);
		frames.next();

		expect(store.get(subagentsForSessionAtom("session-a"))).toEqual([]);
	});
});
