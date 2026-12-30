import { describe, expect, it } from "vitest";
import { SwarmActivityRegistry } from "./swarm-activity.js";

describe("SwarmActivityRegistry", () => {
	it("notifies listeners only when the working set changes", () => {
		const activity = new SwarmActivityRegistry();
		const seen: string[][] = [];
		const unsubscribe = activity.onChanged((ids) => seen.push([...ids]));

		activity.reportWorkingCoordinatorSessions(["queen-b", "queen-a"]);
		activity.reportWorkingCoordinatorSessions(["queen-a", "queen-b"]);
		activity.reportWorkingCoordinatorSessions([]);
		activity.reportWorkingCoordinatorSessions(["queen-c"]);
		unsubscribe();
		activity.reportWorkingCoordinatorSessions([]);

		expect(seen).toEqual([["queen-a", "queen-b"], [], ["queen-c"]]);
		expect(activity.workingCoordinatorSessionIds()).toEqual([]);
		expect(activity.hasWorking()).toBe(false);
	});

	it("keeps notifying other listeners when one throws", () => {
		const activity = new SwarmActivityRegistry();
		const seen: string[][] = [];
		activity.onChanged(() => {
			throw new Error("listener failed");
		});
		activity.onChanged((ids) => seen.push([...ids]));

		activity.reportWorkingCoordinatorSessions(["queen"]);

		expect(seen).toEqual([["queen"]]);
		expect(activity.workingCoordinatorSessionIds()).toEqual(["queen"]);
		expect(activity.hasWorking()).toBe(true);
	});
});
