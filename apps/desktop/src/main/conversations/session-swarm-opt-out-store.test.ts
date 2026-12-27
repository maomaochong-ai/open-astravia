import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readSessionSwarmOptOut, recordSessionSwarmOptOut } from "./session-swarm-opt-out-store.js";

const roots: string[] = [];

afterEach(async () => {
	await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("session swarm opt-out store", () => {
	it("records an opt-out per session and leaves other sessions alone", async () => {
		const root = await mkdtemp(join(tmpdir(), "astravia-swarm-opt-out-"));
		roots.push(root);
		const first = join(root, "first.jsonl");
		const second = join(root, "second.jsonl");

		expect(await readSessionSwarmOptOut(first)).toBe(false);
		await recordSessionSwarmOptOut(first);
		expect(await readSessionSwarmOptOut(first)).toBe(true);
		expect(await readSessionSwarmOptOut(second)).toBe(false);

		await recordSessionSwarmOptOut(first);
		expect(await readSessionSwarmOptOut(first)).toBe(true);
	});
});
