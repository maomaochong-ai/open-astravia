import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resolveSessionDefaultExecutionMode } from "./session-default-execution-mode.js";

const CUTOFF = Date.parse("2026-12-22T00:00:00.000Z");
const migrated = { defaultExecutionMode: "sandbox", fullAccessForSessionsBefore: CUTOFF } as const;

describe("resolveSessionDefaultExecutionMode", () => {
	let root: string;
	beforeEach(async () => {
		root = await mkdtemp(join(tmpdir(), "astravia-session-mode-"));
	});
	afterEach(() => rm(root, { recursive: true, force: true }));

	async function session(header: object): Promise<string> {
		const path = join(root, "session.jsonl");
		await writeFile(path, `${JSON.stringify({ cwd: root, ...header })}\n`, "utf8");
		return path;
	}

	it("reopens sessions created before the migration with full access, in both header formats", async () => {
		const current = await session({ recordType: "conversation.header", createdAt: CUTOFF - 1 });
		expect(await resolveSessionDefaultExecutionMode(migrated, current)).toBe("full-access");
		const legacy = await session({ type: "session", timestamp: "2026-12-01T00:00:00.000Z" });
		expect(await resolveSessionDefaultExecutionMode(migrated, legacy)).toBe("full-access");
	});

	it("uses the default for new sessions, later sessions and headers without a time", async () => {
		expect(await resolveSessionDefaultExecutionMode(migrated, undefined)).toBe("sandbox");
		const later = await session({ recordType: "conversation.header", createdAt: CUTOFF });
		expect(await resolveSessionDefaultExecutionMode(migrated, later)).toBe("sandbox");
		const undated = await session({ recordType: "conversation.header" });
		expect(await resolveSessionDefaultExecutionMode(migrated, undated)).toBe("sandbox");
	});

	it("follows the default when nothing was migrated", async () => {
		const old = await session({ recordType: "conversation.header", createdAt: 1 });
		expect(await resolveSessionDefaultExecutionMode({ defaultExecutionMode: "sandbox" }, old)).toBe("sandbox");
	});
});
