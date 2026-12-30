import {
	CODING_AGENT_BACKGROUND_TASKS_READ,
	CODING_AGENT_SUBAGENTS_READ,
} from "@astravia/coding-agent/session-extensions";
import { describe, expect, it } from "vitest";
import { hasSessionBackgroundWork } from "./session-background-work.js";

type Runtime = Parameters<typeof hasSessionBackgroundWork>[0];

function runtimeWith(
	work: { tasks?: string[]; subagents?: string[] },
	path: string | undefined = "/s/a.jsonl",
): Runtime {
	const answers = new Map<string, unknown>();
	if (work.tasks)
		answers.set(
			CODING_AGENT_BACKGROUND_TASKS_READ.id,
			work.tasks.map((status) => ({ status })),
		);
	if (work.subagents)
		answers.set(
			CODING_AGENT_SUBAGENTS_READ.id,
			work.subagents.map((status) => ({ status })),
		);
	return {
		getSessionPath: () => path,
		hasSessionExtension: (_sessionId: string, token: { readonly id: string }) => answers.has(token.id),
		invokeSessionExtension: async (_sessionId: string, token: { readonly id: string }) => answers.get(token.id),
	} as unknown as Runtime;
}

describe("hasSessionBackgroundWork", () => {
	it.each([
		["a running command", { tasks: ["completed", "running"], subagents: [] }, true],
		["a running subagent", { tasks: [], subagents: ["completed", "running"] }, true],
		["a queued subagent", { tasks: [], subagents: ["queued"] }, true],
		[
			"only settled work",
			{ tasks: ["completed", "failed", "killed"], subagents: ["completed", "interrupted"] },
			false,
		],
		["no background work extension", {}, false],
	])("%s", async (_name, work, expected) => {
		expect(await hasSessionBackgroundWork(runtimeWith(work), "a")).toBe(expected);
	});
});
