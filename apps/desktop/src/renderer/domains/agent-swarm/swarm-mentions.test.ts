import type { SwarmSessionDocument } from "@astravia/agent-swarm";
import { describe, expect, it } from "vitest";
import { readSwarmDirective, SWARM_MENTION_KIND, swarmMentionItems } from "./swarm-mentions";

function document(overrides: Partial<SwarmSessionDocument> = {}): SwarmSessionDocument {
	return {
		schemaVersion: 1,
		id: "swarm-1",
		name: "Swarm",
		cwd: "/work",
		workspaceMode: "shared",
		status: "running",
		coordinator: { id: "coordinator:swarm-1", sessionId: "runtime-1" },
		workers: [
			{ id: "worker-1", handle: "api", title: "接口调研", sessionId: "", state: "running", kind: "readonly" },
			{ id: "worker-2", handle: "docs", sessionId: "", state: "retired", kind: "general" },
			{ id: "worker-3", handle: "ui", sessionId: "", state: "idle", kind: "general" },
		],
		tasks: [],
		board: [],
		createdAt: 0,
		updatedAt: 0,
		...overrides,
	};
}

describe("swarmMentionItems", () => {
	it("lists active workers in dispatch order with their title and bee avatar", () => {
		const items = swarmMentionItems(document());
		expect(items.map((item) => ({ id: item.id, name: item.name, meta: item.meta }))).toEqual([
			{ id: "swarm:api", name: "@api", meta: "接口调研" },
			{ id: "swarm:ui", name: "@ui", meta: undefined },
		]);
		expect(items.every((item) => item.kind === SWARM_MENTION_KIND)).toBe(true);
		expect(items[0]?.avatar).toMatch(/^data:/);
	});

	it("keeps offering candidates while paused so a worker can be resumed by a direct message", () => {
		expect(swarmMentionItems(document({ status: "paused" })).map((item) => item.name)).toEqual(["@api", "@ui"]);
	});

	it("offers no candidates when the swarm has ended", () => {
		for (const status of ["completed", "failed", "cancelled"] as const) {
			expect(swarmMentionItems(document({ status }))).toEqual([]);
		}
		expect(swarmMentionItems(null)).toEqual([]);
	});
});

describe("readSwarmDirective", () => {
	it("takes the first named worker and the rest of the draft as the message", () => {
		expect(
			readSwarmDirective([
				{ kind: "member", memberId: "swarm:api", handle: "api", label: "api" },
				{ kind: "text", text: "  check the logs " },
			]),
		).toEqual({ worker: "api", text: "check the logs" });
	});

	it("ignores member tokens that do not name a swarm worker", () => {
		expect(
			readSwarmDirective([
				{ kind: "member", memberId: "team:builder", handle: "builder", label: "builder" },
				{ kind: "text", text: "hello" },
			]),
		).toBeNull();
		expect(readSwarmDirective([{ kind: "text", text: "just text" }])).toBeNull();
	});
});
