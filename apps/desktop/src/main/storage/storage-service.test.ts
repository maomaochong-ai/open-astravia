import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { StorageCandidate } from "../../shared/storage.js";
import type { ProcessUsage } from "./process-usage.js";
import { scanStorage } from "./storage-scanner.js";
import { StorageScanRequiredError, StorageService } from "./storage-service.js";

const NOW = Date.UTC(2026, 11, 3);
const DAY = 24 * 60 * 60 * 1000;
const MB = 1024 * 1024;

let home: string;
let running: string[];
let processes: ProcessUsage | null;
let trashed: string[];
let appCacheClears: number;
let now: number;
let outside: string;

async function write(path: string, size = 10, ageDays = 60): Promise<void> {
	const target = join(home, path);
	await mkdir(dirname(target), { recursive: true });
	await writeFile(target, Buffer.alloc(size, 1));
	const at = new Date(NOW - ageDays * DAY);
	await utimes(target, at, at);
}

async function writeSession(name: string, cwd: string, ageDays: number): Promise<string> {
	const path = `conversation/.astravia/sessions/${name}.jsonl`;
	await write(path, 1, ageDays);
	await writeFile(join(home, path), cwd);
	const at = new Date(NOW - ageDays * DAY);
	await utimes(join(home, path), at, at);
	return join(home, path);
}

function createService(): StorageService {
	return new StorageService({
		home,
		appDataDir: join(home, "electron-user-data"),
		conversationSessionDir: join(home, "conversation/.astravia/sessions"),
		readSessionCwd: (path) => readFile(path, "utf8").catch(() => undefined),
		runningSessionPaths: () => running,
		readProcessUsage: async () => processes,
		clearAppCache: async () => {
			appCacheClears += 1;
		},
		trash: async (path) => {
			trashed.push(path);
			await rm(path, { recursive: true });
		},
		onError: () => {},
		runScan: async (input) => scanStorage(input),
		now: () => now,
	});
}

beforeEach(async () => {
	home = await realpath(await mkdtemp(join(tmpdir(), "astravia-storage-")));
	outside = await realpath(await mkdtemp(join(tmpdir(), "astravia-outside-")));
	running = [];
	processes = { commands: ["/usr/bin/other"], cwds: ["/"] };
	trashed = [];
	appCacheClears = 0;
	now = NOW;

	await write("conversation/idle/package.json");
	await write("conversation/idle/package-lock.json");
	await write("conversation/idle/report.md");
	await write("conversation/idle/node_modules/a/index.js", 3 * MB, 0);
	await writeSession("idle", join(home, "conversation/idle"), 60);

	await write("conversation/recent/package.json");
	await write("conversation/recent/package-lock.json");
	await write("conversation/recent/node_modules/a/index.js", 2 * MB);
	await writeSession("recent", join(home, "conversation/recent"), 1);

	await write("workspace/app/package.json");
	await write("workspace/app/dist/bundle.js", 2 * MB);
	await write("workspace/app/out/final.mp4", 2 * MB);
	await write("workspace/deploy/package.json");
	await write("workspace/deploy/build/server.js", 2 * MB);
	await write("workspace/deploy/build/data/oryn.db");
	await write("workspace/py/.venv/pyvenv.cfg");
	await write("workspace/py/.venv/lib/a.py", 2 * MB);

	await write("runtimes/.npm-cache/_cacache/blob", 4 * MB);
	await write("runtimes/.npm-cache/_npx/abc/node_modules/tool/index.js", 2 * MB);
	await writeFile(join(home, "runtimes/.npm-cache/_npx/abc/package.json"), '{"dependencies":{"@acme/mcp":"1"}}');
	await write("runtimes/.npm-global/bin/agent-browser", 2 * MB);
	await write("electron-user-data/Cache/data", MB);
	await write("plugin-data/astravia-ui-design/design-engine/0.4.0/package.json");
	await write("plugin-data/astravia-ui-design/design-engine/0.4.0/package-lock.json");
	await write("plugin-data/astravia-ui-design/design-engine/0.4.0/node_modules/vite/index.js", 2 * MB);
	await write("plugin-data/astravia-ui-design/.storage/objects/a.bin", 2 * MB);
	await write("knowledges/raws/book.pdf", 2 * MB);
	await write("turn-snapshots/svn-app-0123456789abcdef.git/objects/pack/a.pack", 2 * MB);
	await write("agent/auth.json");
});

afterEach(async () => {
	await rm(home, { recursive: true, force: true });
	await rm(outside, { recursive: true, force: true });
});

const byPath = (candidates: readonly StorageCandidate[], path: string) =>
	candidates.find((candidate) => candidate.path === path);

describe("存储扫描", () => {
	it("只把可清理的目录列为条目，用户数据、登录态、插件数据和运行时都不出现", async () => {
		const scan = await createService().scan();
		expect(scan.candidates.map((candidate) => [candidate.path, candidate.tier, candidate.disposal]).sort()).toEqual([
			["conversation/idle/node_modules", "manual", "delete"],
			["conversation/recent/node_modules", "review", "delete"],
			["electron-user-data/Cache", "manual", "delete"],
			["runtimes/.npm-cache/_cacache", "manual", "delete"],
			["runtimes/.npm-cache/_npx/abc", "review", "delete"],
			["turn-snapshots/svn-app-0123456789abcdef.git", "manual", "delete"],
			["workspace/app/dist", "review", "trash"],
			["workspace/py/.venv", "review", "trash"],
		]);
	});

	it("各分组与可手动清理的条目相加等于总占用", async () => {
		const scan = await createService().scan();
		const groups = scan.groups.reduce((sum, group) => sum + group.bytes, 0);
		const manual = scan.candidates
			.filter((candidate) => candidate.tier === "manual")
			.reduce((sum, candidate) => sum + candidate.bytes, 0);
		expect(groups + manual).toBe(scan.totalBytes);
	});

	it("本轮审阅快照可以清理，但有会话在跑时跳过", async () => {
		const service = createService();
		const snapshot = byPath((await service.scan()).candidates, "turn-snapshots/svn-app-0123456789abcdef.git");
		expect(snapshot).toMatchObject({ kind: "turn-snapshot", group: "plugins", tier: "manual", disposal: "delete" });
		running.push(join(home, "conversation/.astravia/sessions/recent.jsonl"));
		expect((await service.clean([snapshot?.id ?? ""], "settings")).items[0]).toMatchObject({
			ok: false,
			reason: "running-session",
		});
		expect(existsSync(join(home, "turn-snapshots/svn-app-0123456789abcdef.git"))).toBe(true);
		running.length = 0;
		expect((await service.clean([snapshot?.id ?? ""], "settings")).items[0]).toMatchObject({ ok: true });
		expect(existsSync(join(home, "turn-snapshots/svn-app-0123456789abcdef.git"))).toBe(false);
	});

	it("不跟随符号链接，链接指向的外部目录既不计入也不可清理", async () => {
		await mkdir(join(outside, "node_modules"));
		await writeFile(join(outside, "node_modules/big"), Buffer.alloc(8 * MB, 1));
		await mkdir(join(home, "workspace/linked"));
		await writeFile(join(home, "workspace/linked/package.json"), "{}");
		await symlink(join(outside, "node_modules"), join(home, "workspace/linked/node_modules"), "junction");
		const scan = await createService().scan();
		expect(byPath(scan.candidates, "workspace/linked/node_modules")).toBeUndefined();
		expect(scan.largest.find((owner) => owner.path === "workspace/linked")?.bytes).toBeLessThan(MB);
	});

	it("对话和项目可以逐层看到较大的内容，依赖目录不再展开", async () => {
		await write("workspace/app/assets/video/intro.mp4", 5 * MB);
		const { explorer } = await createService().scan();
		const app = explorer.owners[0];
		expect(app?.path).toBe("workspace/app");
		expect(app?.children.map((node) => node.name)).toEqual(["assets", "dist", "out"]);
		expect(app?.children[0]?.children?.[0]).toMatchObject({
			name: "video",
			children: [{ name: "intro.mp4", directory: false }],
		});
		const idle = explorer.owners.find((owner) => owner.path === "conversation/idle");
		expect(idle?.children).toEqual([{ name: "node_modules", bytes: expect.any(Number), directory: true }]);
		expect(explorer.totalBytes).toBe(explorer.owners.reduce((sum, owner) => sum + owner.bytes, 0));
	});

	it("很小的项目也列出，并能看到里面的内容", async () => {
		await write("workspace/tiny/notes/a.md");
		const tiny = (await createService().scan()).explorer.owners.find((owner) => owner.path === "workspace/tiny");
		expect(tiny?.children).toMatchObject([{ name: "notes", children: [{ name: "a.md" }] }]);
	});
});

describe("删除整个项目", () => {
	it("移到废纸篓并留下记录，之后的结果里不再出现", async () => {
		const service = createService();
		await service.scan();
		expect(await service.trashOwner("workspace/app")).toBeNull();
		expect(trashed).toEqual([join(home, "workspace/app")]);
		expect(service.getLastScan()?.explorer.owners.map((owner) => owner.path)).not.toContain("workspace/app");
		expect(await readFile(join(home, "storage-cleanup-log.jsonl"), "utf8")).toContain('"path":"workspace/app"');
	});

	it("扫描没列出的路径、消息渠道的对话、正在使用或换成链接的目录都不删除", async () => {
		await write("im-gateway/conversation/chat/a.txt");
		const service = createService();
		await service.scan();
		for (const path of ["knowledges", "../outside", "workspace", "workspace/app/out"]) {
			expect(await service.trashOwner(path)).toBe("not-found");
		}
		expect(await service.trashOwner("im-gateway/conversation/chat")).toBe("not-allowed");
		processes?.cwds.push(join(home, "workspace/app/out"));
		expect(await service.trashOwner("workspace/app")).toBe("in-use");
		running.push(join(home, "conversation/.astravia/sessions/idle.jsonl"));
		expect(await service.trashOwner("conversation/idle")).toBe("running-session");
		await rm(join(home, "workspace/py"), { recursive: true });
		await symlink(outside, join(home, "workspace/py"), "junction");
		expect(await service.trashOwner("workspace/py")).toBe("changed");
		expect(trashed).toEqual([]);
	});
});

describe("清理", () => {
	it("用户在设置页扫描并清理后，缓存和闲置依赖被删除，产物保留，且留下记录", async () => {
		const service = createService();
		const scan = await service.scan();
		const manual = scan.candidates.filter((candidate) => candidate.tier === "manual");
		const result = await service.clean(
			manual.map((candidate) => candidate.id),
			"settings",
		);

		expect(result.items.every((item) => item.ok)).toBe(true);
		expect(result.freedBytes).toBe(manual.reduce((sum, candidate) => sum + candidate.bytes, 0));
		expect(existsSync(join(home, "conversation/idle/node_modules"))).toBe(false);
		expect(existsSync(join(home, "conversation/idle/report.md"))).toBe(true);
		expect(existsSync(join(home, "conversation/recent/node_modules"))).toBe(true);
		expect(appCacheClears).toBe(1);
		const log = await readFile(join(home, "storage-cleanup-log.jsonl"), "utf8");
		expect(log).toContain('"path":"conversation/idle/node_modules"');
		expect(log).toContain('"restoreCommand":"npm ci"');
		expect((await service.scan()).candidates.map((candidate) => candidate.path)).not.toContain(
			"conversation/idle/node_modules",
		);
	});

	it("宿主提议的条目经审批后，不保证能还原的只进废纸篓", async () => {
		const service = createService();
		const scan = await service.scan();
		const dist = byPath(scan.candidates, "workspace/app/dist");
		const result = await service.clean([dist?.id ?? ""], "agent");
		expect(result).toMatchObject({ freedBytes: 0, trashedBytes: dist?.bytes });
		expect(trashed).toEqual([join(home, "workspace/app/dist")]);
	});

	it("设置页不能清理需要判断的条目，任何来源都不能传入扫描结果之外的路径", async () => {
		const service = createService();
		const scan = await service.scan();
		const venv = byPath(scan.candidates, "workspace/py/.venv")?.id ?? "";
		expect((await service.clean([venv], "settings")).items[0]).toMatchObject({ ok: false, reason: "not-allowed" });
		for (const id of ["agent/auth.json", "dependencies:../outside", "dependencies:knowledges"]) {
			expect((await service.clean([id], "agent")).items[0]).toMatchObject({ ok: false, reason: "not-found" });
		}
		expect(existsSync(join(home, "agent/auth.json"))).toBe(true);
	});

	it("没有有效扫描时拒绝清理", async () => {
		const service = createService();
		await expect(service.clean(["x"], "agent")).rejects.toBeInstanceOf(StorageScanRequiredError);
		await service.scan();
		now += 2 * 60 * 60 * 1000;
		await expect(service.clean(["x"], "agent")).rejects.toBeInstanceOf(StorageScanRequiredError);
	});

	it.each([
		[
			"扫描后会话开始运行",
			"conversation/idle/node_modules",
			() => running.push(join(home, "conversation/.astravia/sessions/idle.jsonl")),
			"running-session",
		],
		[
			"有进程的工作目录在项目里",
			"workspace/app/dist",
			() => processes?.cwds.push(join(home, "workspace/app")),
			"in-use",
		],
		[
			"npx 服务改了进程标题，但父进程仍带着包名",
			"runtimes/.npm-cache/_npx/abc",
			() => processes?.commands.push("npm exec @acme/mcp"),
			"in-use",
		],
		[
			"正在安装依赖",
			"runtimes/.npm-cache/_cacache",
			() => processes?.commands.push("node /x/npm/bin/npm-cli.js install react"),
			"install-running",
		],
		[
			"读不到进程信息",
			"workspace/py/.venv",
			() => {
				processes = null;
			},
			"usage-unknown",
		],
		[
			"有会话在运行时清界面缓存会掐断模型请求",
			"electron-user-data/Cache",
			() => running.push(join(home, "conversation/.astravia/sessions/recent.jsonl")),
			"running-session",
		],
	])("%s时不清理", async (_name, path, arrange, reason) => {
		const service = createService();
		const id = byPath((await service.scan()).candidates, path)?.id ?? "";
		arrange();
		expect((await service.clean([id], "agent")).items[0]).toMatchObject({ ok: false, reason });
		expect(existsSync(join(home, path))).toBe(true);
		expect(appCacheClears).toBe(0);
	});

	it("常驻的 npx 服务不妨碍清理下载缓存", async () => {
		processes?.commands.push("npm exec @acme/mcp", "node /x/npm/bin/npx-cli.js @acme/mcp");
		const service = createService();
		const id = byPath((await service.scan()).candidates, "runtimes/.npm-cache/_cacache")?.id ?? "";
		expect((await service.clean([id], "settings")).items[0]).toMatchObject({ ok: true });
	});

	it("无关的 npx 进程不会拦住某个具体 npx 包的清理", async () => {
		// 括号缺失时 `\bnpx\b || (npm exec && 包名)` 会让任何 npx 命令都算占用，
		// 一个无关的 npx 进程就能把清理永久拦住。
		await write("runtimes/.npm-cache/_npx/aaa/node_modules/@acme/mcp/index.js", 2 * MB);
		processes?.commands.push("npx some-other-tool");
		const service = createService();
		const id = byPath((await service.scan()).candidates, "runtimes/.npm-cache/_npx/aaa")?.id ?? "";
		expect((await service.clean([id], "agent")).items[0]).toMatchObject({ ok: true });
	});

	it("扫描后情况变了就不清理：父目录换成链接、锁文件消失、产物里多了数据库、对话又被使用", async () => {
		const service = createService();
		const { candidates } = await service.scan();
		const id = (path: string) => byPath(candidates, path)?.id ?? "";

		await writeSession("idle", join(home, "conversation/idle"), 0);
		expect((await service.clean([id("conversation/idle/node_modules")], "settings")).items[0]?.reason).toBe(
			"changed",
		);

		await rm(join(home, "conversation/recent/package-lock.json"));
		expect((await service.clean([id("conversation/recent/node_modules")], "agent")).items[0]?.reason).toBe("changed");

		await writeFile(join(home, "workspace/app/dist/prod.sqlite"), "x");
		expect((await service.clean([id("workspace/app/dist")], "agent")).items[0]?.reason).toBe("changed");

		await mkdir(join(outside, ".venv"));
		await writeFile(join(outside, ".venv/pyvenv.cfg"), "x");
		await rm(join(home, "workspace/py"), { recursive: true });
		await symlink(outside, join(home, "workspace/py"), "junction");
		expect((await service.clean([id("workspace/py/.venv")], "agent")).items[0]?.reason).toBe("changed");
		expect(existsSync(join(outside, ".venv/pyvenv.cfg"))).toBe(true);
	});
});
