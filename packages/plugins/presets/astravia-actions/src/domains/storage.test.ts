import type { PluginOfficialStorageScan } from "@astravia-org/plugin-sdk";
import { beforeEach, describe, expect, it } from "vitest";
import { registerStorageActions } from "./storage";

type Args = { input: unknown; signal: AbortSignal };
type Registered = {
	id: string;
	effect: string;
	handler: (args: Args) => Promise<Record<string, unknown>>;
	assertReady?: (args: Args) => Promise<void>;
};

const candidate = (id: string, bytes: number, blocked?: string): PluginOfficialStorageScan["candidates"][number] => ({
	id,
	kind: "dependencies",
	group: "projects",
	path: id,
	bytes,
	lastActiveAt: null,
	tier: "review",
	disposal: "delete",
	restoreCommand: null,
	evidence: [],
	...(blocked ? { blocked } : {}),
});

let scan: PluginOfficialStorageScan | null;
let cleaned: string[];
const actions = new Map<string, Registered>();

const run = (id: string, input: unknown) => ({ input, signal: new AbortController().signal, action: actions.get(id)! });
const ready = async (input: unknown) => {
	const { action, ...args } = run("storage.manage", input);
	await action.assertReady?.(args);
};
const cleanInput = (...ids: string[]) => ({ operation: "clean", items: ids.map((id) => ({ id, reason: "闲置" })) });

beforeEach(() => {
	cleaned = [];
	scan = { scannedAt: 1, home: "/h", totalBytes: 0, groups: [], candidates: [], largest: [] };
	actions.clear();
	registerStorageActions({
		appActions: { register: (action: Registered) => actions.set(action.id, action) },
		official: {
			storageUsage: {
				scan: async () => scan,
				getLastScan: async () => scan,
				clean: async (ids: string[]) => {
					cleaned.push(...ids);
					return { freedBytes: 1, trashedBytes: 0, items: [] };
				},
			},
		},
	} as never);
});

describe("storage actions", () => {
	it("扫描只读，清理走写操作审批", () => {
		expect(actions.get("storage.query")?.effect).toBe("read");
		expect(actions.get("storage.manage")?.effect).toBe("write");
	});

	it("扫描结果只返回最大的 100 条，其余给出数量与体积", async () => {
		scan!.candidates = Array.from({ length: 102 }, (_, index) => candidate(`c${index}`, index + 1));
		const { action, ...args } = run("storage.query", { operation: "scan" });
		const result = await action.handler(args);
		expect((result.candidates as { id: string }[])[0]?.id).toBe("c101");
		expect(result.candidates).toHaveLength(100);
		expect(result.omittedCandidates).toEqual({ count: 2, bytes: 3 });
	});

	it("没扫描过、id 不在扫描结果里、正在使用的条目，都在弹出审批之前拒绝", async () => {
		scan!.candidates = [candidate("ok", 1), candidate("busy", 1, "in-use")];
		await expect(ready(cleanInput("ok"))).resolves.toBeUndefined();
		await expect(ready(cleanInput("ok", "/etc"))).rejects.toMatchObject({ code: "ACTION_NOT_FOUND" });
		await expect(ready(cleanInput("busy"))).rejects.toMatchObject({ code: "ACTION_INVALID_INPUT" });
		scan = null;
		await expect(ready(cleanInput("ok"))).rejects.toMatchObject({ code: "ACTION_INVALID_INPUT" });
	});

	it("只清理用户审批后留下的条目", async () => {
		const { action, ...args } = run("storage.manage", cleanInput("a"));
		await expect(action.handler(args)).resolves.toMatchObject({ operation: "clean", freedBytes: 1 });
		expect(cleaned).toEqual(["a"]);
	});
});
