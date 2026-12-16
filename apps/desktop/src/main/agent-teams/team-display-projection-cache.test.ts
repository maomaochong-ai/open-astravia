import type { TeamSessionDocument } from "@astravia/agent-team";
import { describe, expect, it, vi } from "vitest";
import type { DesktopTeamConversationDisplay } from "../../preload/api-types/team-conversation-display.js";
import { memoizeTeamDisplayProjection, type TeamDisplayProjection } from "./team-display-projection-cache";

function session(id: string, revision: number): TeamSessionDocument {
	return { id, revision } as unknown as TeamSessionDocument;
}

function display(): DesktopTeamConversationDisplay {
	return {} as DesktopTeamConversationDisplay;
}

describe("memoizeTeamDisplayProjection", () => {
	it("reuses the projection of the same document revision", async () => {
		const project = vi.fn(async () => display());
		const projectOnce = memoizeTeamDisplayProjection(project, { now: () => 0 });
		const target = session("session", 3);

		const first = await projectOnce(target);
		const second = await projectOnce(target);

		expect(second).toBe(first);
		expect(project).toHaveBeenCalledOnce();
	});

	it("projects again once the session revision advances", async () => {
		const project = vi.fn(async () => display());
		const projectOnce = memoizeTeamDisplayProjection(project, { now: () => 0 });

		await projectOnce(session("session", 3));
		await projectOnce(session("session", 4));

		expect(project).toHaveBeenCalledTimes(2);
	});

	it("projects again after the reuse window closes", async () => {
		let clock = 0;
		const project = vi.fn(async () => display());
		const projectOnce = memoizeTeamDisplayProjection(project, { now: () => clock, reuseMs: 50 });

		await projectOnce(session("session", 3));
		clock = 51;
		await projectOnce(session("session", 3));

		expect(project).toHaveBeenCalledTimes(2);
	});

	it("keeps several recent sessions cached while switching between them", async () => {
		const project = vi.fn(async (_session) => display());
		const projectOnce = memoizeTeamDisplayProjection(project, { now: () => 0 });
		const first = session("first", 1);
		const second = session("second", 1);

		const firstProjection = await projectOnce(first);
		await projectOnce(second);
		await projectOnce(first);

		expect(project).toHaveBeenCalledTimes(2);
		expect(await projectOnce(first)).toBe(firstProjection);
	});

	it("does not cache a failed projection", async () => {
		const project = vi
			.fn<TeamDisplayProjection>()
			.mockRejectedValueOnce(new Error("projection failed"))
			.mockResolvedValueOnce(display());
		const projectOnce = memoizeTeamDisplayProjection(project, { now: () => 0 });
		const target = session("session", 3);

		await expect(projectOnce(target)).rejects.toThrow("projection failed");
		await expect(projectOnce(target)).resolves.toEqual(display());
		expect(project).toHaveBeenCalledTimes(2);
	});
});
