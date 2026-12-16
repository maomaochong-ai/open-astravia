import { existsSync, mkdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AsyncCommandResult, AsyncCommandRunner } from "./exec-async.js";
import { ensureDirIfMissingSync, writeFileIfChanged, writeFileIfChangedSync } from "./fs-utils.js";
import { type GitToolDeps, GitToolManager } from "./git-tool.js";
import { RuntimeManager } from "./manager.js";
import { executablePathFor, installDir, npmGlobalBinDir, runtimesDir } from "./paths.js";

vi.mock("../logger.js", () => ({
	getAppLogger: () => ({ info: () => undefined, warn: () => undefined, error: () => undefined }),
}));

const ORIGINAL_PLATFORM = process.platform;
const ORIGINAL_ENV = { ...process.env };

function setPlatform(platform: NodeJS.Platform): void {
	Object.defineProperty(process, "platform", { value: platform, configurable: true });
}

function createStubGitManager(onDetect?: () => Promise<void>): GitToolManager {
	const deps: GitToolDeps = {
		platform: "win32",
		env: { PATH: "" },
		exists: () => false,
		run: async () => ({ status: 1, stdout: "", stderr: "" }),
		readOsRelease: () => undefined,
		launchXcodeInstaller: () => undefined,
		download: async () => undefined,
		sha256File: async () => "",
		extractArchive: async () => undefined,
		managed: {
			entry: undefined,
			version: "2.55.0.5",
			tag: "v2.55.0.windows.5",
			sources: [],
			binDir: "",
			executablePath: "",
			installDir: "",
			cacheDir: "",
		},
	};
	const manager = new GitToolManager(deps);
	if (onDetect) {
		const originalDetect = manager.detect.bind(manager);
		manager.detect = async () => {
			await onDetect();
			return originalDetect();
		};
	}
	return manager;
}

async function flushMicrotasks(): Promise<void> {
	for (let i = 0; i < 6; i += 1) {
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
}

describe("fs-utils", () => {
	let root = "";

	beforeEach(async () => {
		root = await mkdtemp(join(tmpdir(), "astravia-fs-utils-"));
	});

	afterEach(async () => {
		await rm(root, { recursive: true, force: true });
	});

	it("skips rewriting unchanged files in sync and async helpers", async () => {
		const syncFile = join(root, "sub", "a.ini");
		expect(writeFileIfChangedSync(syncFile, "hello")).toBe(true);
		const past = new Date(2020, 0, 1);
		utimesSync(syncFile, past, past);
		expect(writeFileIfChangedSync(syncFile, "hello")).toBe(false);
		expect(statSync(syncFile).mtimeMs).toBe(past.getTime());
		expect(writeFileIfChangedSync(syncFile, "updated")).toBe(true);
		expect(readFileSync(syncFile, "utf-8")).toBe("updated");

		const asyncFile = join(root, "sub2", "b.cmd");
		await expect(writeFileIfChanged(asyncFile, "world")).resolves.toBe(true);
		utimesSync(asyncFile, past, past);
		await expect(writeFileIfChanged(asyncFile, "world")).resolves.toBe(false);
		expect(statSync(asyncFile).mtimeMs).toBe(past.getTime());

		expect(ensureDirIfMissingSync(join(root, "sub"))).toBe(false);
		expect(ensureDirIfMissingSync(join(root, "sub3"))).toBe(true);
	});
});

describe("RuntimeManager Windows warm-start and async detection", () => {
	let root = "";

	beforeEach(async () => {
		root = await mkdtemp(join(tmpdir(), "astravia-runtime-mgr-"));
		process.env.ASTRAVIA_CODING_AGENT_DIR = join(root, "agent");
	});

	afterEach(async () => {
		setPlatform(ORIGINAL_PLATFORM);
		for (const key of Object.keys(process.env)) {
			if (!(key in ORIGINAL_ENV)) {
				delete process.env[key];
			}
		}
		Object.assign(process.env, ORIGINAL_ENV);
		await rm(root, { recursive: true, force: true });
	});

	function seedManagedWindowsRuntimes(): {
		nodeExe: string;
		pythonExe: string;
	} {
		setPlatform("win32");
		const nodeExe = executablePathFor("node");
		const nodeRoot = installDir("node");
		mkdirSync(join(nodeRoot, "node_modules", "npm", "bin"), { recursive: true });
		writeFileSync(nodeExe, "node");
		writeFileSync(join(nodeRoot, "node_modules", "npm", "bin", "npm-cli.js"), "// npm");
		writeFileSync(join(nodeRoot, "node_modules", "npm", "bin", "npx-cli.js"), "// npx");

		const pythonExe = executablePathFor("python");
		mkdirSync(installDir("python"), { recursive: true });
		writeFileSync(pythonExe, "python");
		return { nodeExe, pythonExe };
	}

	it("does not rewrite unchanged shim or config files during warm applyEnv() on Windows", async () => {
		seedManagedWindowsRuntimes();
		const manager = new RuntimeManager({
			execCommand: async () => ({ status: 1, stdout: "", stderr: "" }),
			git: createStubGitManager(),
		});

		// First (cold) applyEnv generates all config & shim files.
		manager.applyEnv();
		await flushMicrotasks();

		const trackedFiles = [
			join(runtimesDir(), ".npmrc"),
			join(npmGlobalBinDir(), "npm.cmd"),
			join(npmGlobalBinDir(), "npx.cmd"),
			join(installDir("python"), "Lib", "site-packages", "sitecustomize.py"),
			join(installDir("python"), "pip.ini"),
		];
		for (const file of trackedFiles) {
			expect(existsSync(file), `expected ${file} to exist`).toBe(true);
		}

		// Backdate mtimes to prove warm applyEnv() performs zero rewrites.
		const past = new Date(2021, 5, 1, 0, 0, 0);
		for (const file of trackedFiles) {
			utimesSync(file, past, past);
		}

		manager.applyEnv();
		await flushMicrotasks();

		for (const file of trackedFiles) {
			expect(statSync(file).mtimeMs, `expected warm applyEnv() not to rewrite ${file}`).toBe(past.getTime());
		}

		// Stale file gets rewritten while untouched files stay untouched.
		writeFileSync(trackedFiles[0], "registry=https://stale.example\n", "utf-8");
		utimesSync(trackedFiles[0], past, past);
		manager.applyEnv();
		await flushMicrotasks();

		expect(readFileSync(trackedFiles[0], "utf-8")).not.toContain("stale.example");
		for (const file of trackedFiles.slice(1)) {
			expect(statSync(file).mtimeMs).toBe(past.getTime());
		}
	});

	it("skips spawning python -m pip --version when Windows pip shims are already up to date", async () => {
		const { pythonExe } = seedManagedWindowsRuntimes();
		const calls: Array<{ command: string; args: readonly string[] }> = [];
		const execCommand: AsyncCommandRunner = async (command, args) => {
			calls.push({ command, args });
			if (command === pythonExe && args[0] === "-m" && args[1] === "pip" && args[2] === "--version") {
				return { status: 0, stdout: "pip 25.0 from python", stderr: "" };
			}
			return { status: 1, stdout: "", stderr: "" };
		};

		const scriptsDir = join(installDir("python"), "Scripts");
		mkdirSync(scriptsDir, { recursive: true });
		// Simulate python-build-standalone shipping pip.exe without Astravia's pip.cmd wrapper.
		writeFileSync(join(scriptsDir, "pip.exe"), "pip");

		const manager = new RuntimeManager({ execCommand, git: createStubGitManager() });
		await manager.initialize();

		const pipVersionCallsAfterFirstInit = calls.filter(
			(call) => call.command === pythonExe && call.args.join(" ") === "-m pip --version",
		);
		expect(pipVersionCallsAfterFirstInit).toHaveLength(1);
		const pipCmd = join(scriptsDir, "pip.cmd");
		const pip3Cmd = join(scriptsDir, "pip3.cmd");
		expect(existsSync(pipCmd)).toBe(true);
		expect(existsSync(pip3Cmd)).toBe(true);

		const past = new Date(2022, 0, 1);
		utimesSync(pipCmd, past, past);
		utimesSync(pip3Cmd, past, past);

		// Second (warm) initialize must NOT spawn python -m pip --version or rewrite shims.
		calls.length = 0;
		await manager.initialize();

		const pythonCallsOnWarmInit = calls.filter((call) => call.command === pythonExe);
		expect(pythonCallsOnWarmInit).toEqual([]);
		expect(statSync(pipCmd).mtimeMs).toBe(past.getTime());
		expect(statSync(pip3Cmd).mtimeMs).toBe(past.getTime());

		// If a shim becomes stale, initialize regenerates it asynchronously.
		writeFileSync(pipCmd, "@echo off\r\nREM stale\r\n", "utf-8");
		await manager.initialize();
		expect(
			calls.filter((call) => call.command === pythonExe && call.args.join(" ") === "-m pip --version"),
		).toHaveLength(1);
		expect(readFileSync(pipCmd, "utf-8")).toContain(`"${pythonExe}" -m pip %*`);
	});

	it("runs node, python, and git detection concurrently during initialize() and redetect()", async () => {
		const started: string[] = [];
		const resolvers: Array<() => void> = [];
		const waitGate = (label: string): Promise<void> => {
			started.push(label);
			return new Promise((resolve) => {
				resolvers.push(resolve);
			});
		};

		const execCommand: AsyncCommandRunner = async (command, args): Promise<AsyncCommandResult> => {
			if (command === "node" && args[0] === "--version") {
				await waitGate("node");
				return { status: 1, stdout: "", stderr: "" };
			}
			if (command === "python3" && args[0] === "--version") {
				await waitGate("python");
				return { status: 1, stdout: "", stderr: "" };
			}
			return { status: 1, stdout: "", stderr: "" };
		};

		const git = createStubGitManager(() => waitGate("git"));
		const manager = new RuntimeManager({ execCommand, git });

		const initPromise = manager.initialize();
		await flushMicrotasks();
		expect(new Set(started)).toEqual(new Set(["node", "python", "git"]));
		while (resolvers.length > 0) resolvers.shift()?.();
		await initPromise;

		started.length = 0;
		const redetectPromise = manager.redetect();
		await flushMicrotasks();
		expect(new Set(started)).toEqual(new Set(["node", "python", "git"]));
		while (resolvers.length > 0) resolvers.shift()?.();
		const status = await redetectPromise;
		expect(status.git.available).toBe(false);
	});
});
