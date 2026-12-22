import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseSessionArchives } from "../../shared/session-archives.js";
import {
	archiveSession,
	forgetSessionArchives,
	listSessionArchives,
	onSessionArchivesChanged,
	resetSessionArchivesCache,
} from "./session-archives-store.js";

const roots: string[] = [];

function tempFile(): string {
	const root = mkdtempSync(join(tmpdir(), "astravia-archives-"));
	roots.push(root);
	resetSessionArchivesCache();
	return join(root, "session-archives.json");
}

function onDisk(filePath: string): ReturnType<typeof parseSessionArchives> {
	return parseSessionArchives(JSON.parse(readFileSync(filePath, "utf-8")) as unknown);
}

afterEach(() => {
	resetSessionArchivesCache();
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("session archives store", () => {
	it("persists archives, unpins on archive, and forgets deleted sessions", () => {
		const filePath = tempFile();
		const unpinned: string[] = [];
		archiveSession({ path: "/a.jsonl", archived: true }, { filePath, unpin: (path) => unpinned.push(path) });
		archiveSession({ path: "/b.jsonl", archived: true }, { filePath, unpin: () => undefined });
		expect(unpinned).toEqual(["/a.jsonl"]);
		forgetSessionArchives(["/a.jsonl"], filePath);
		expect([...onDisk(filePath).keys()]).toEqual(["/b.jsonl"]);
		resetSessionArchivesCache();
		expect([...listSessionArchives(filePath).keys()]).toEqual(["/b.jsonl"]);
	});

	it("tells listeners about changes but not about no-ops", () => {
		const filePath = tempFile();
		const seen: string[][] = [];
		const off = onSessionArchivesChanged((archives) => seen.push([...archives.keys()]));
		try {
			archiveSession({ path: "/a.jsonl", archived: false }, { filePath, unpin: () => undefined });
			forgetSessionArchives(["/missing.jsonl"], filePath);
			archiveSession({ path: "/a.jsonl", archived: true }, { filePath, unpin: () => undefined });
			archiveSession({ path: "/a.jsonl", archived: false }, { filePath, unpin: () => undefined });
		} finally {
			off();
		}
		expect(seen).toEqual([["/a.jsonl"], []]);
	});

	it("starts empty when the file is missing or corrupt", () => {
		const filePath = tempFile();
		expect(listSessionArchives(filePath).size).toBe(0);
		resetSessionArchivesCache();
		expect(listSessionArchives(filePath).size).toBe(0);
	});
});
