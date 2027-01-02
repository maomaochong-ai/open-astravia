import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FileSwarmSnapshotStore } from "./swarm-snapshot-store.js";

describe("FileSwarmSnapshotStore", () => {
	let directory: string;

	beforeEach(async () => {
		directory = await mkdtemp(join(tmpdir(), "astravia-swarm-snapshots-"));
	});

	afterEach(async () => {
		await rm(directory, { recursive: true, force: true });
	});

	it("stores a snapshot once per content and loads it back from a new store instance", async () => {
		const store = new FileSwarmSnapshotStore(directory);
		const snapshot = { files: { "src/a.ts": "export const a = 1;" } };
		const ref = await store.save(snapshot);
		expect(await store.save(snapshot)).toBe(ref);
		expect(await store.save({ files: { ...snapshot.files } })).toBe(ref);

		const reloaded = new FileSwarmSnapshotStore(directory).load(ref);
		expect(reloaded?.files).toEqual(snapshot.files);
	});

	it("returns undefined for a missing snapshot and rejects path-like refs", () => {
		const store = new FileSwarmSnapshotStore(directory);
		expect(store.load("../../etc/passwd")).toBeUndefined();
		expect(store.load("deadbeef")).toBeUndefined();
	});
});
