import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join, parse } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildWindowsSandboxEnvArgs } from "./windows-host.js";
import {
	buildWindowsSandboxPolicy,
	buildWindowsSandboxPolicyArgs,
	collectWindowsToolchainInfo,
} from "./windows-policy.js";

describe("Windows sandbox toolchains", () => {
	let root: string;
	let home: string;
	let tempRoot: string;
	beforeEach(async () => {
		root = await mkdtemp(join(tmpdir(), "astravia-toolchains-"));
		home = join(root, "user");
		tempRoot = join(root, "temp");
		return () => rm(root, { recursive: true, force: true });
	});

	async function directories(...paths: string[]) {
		await Promise.all(paths.map((path) => mkdir(path, { recursive: true })));
	}

	function policyFor(env: Record<string, string>) {
		return buildWindowsSandboxPolicy({
			cwd: join(root, "workspace"),
			shellCommandPath: join(root, "shell", "pwsh.exe"),
			tempRoot,
			env: { USERPROFILE: home, ...env },
		});
	}

	function expectReadOnly(policy: ReturnType<typeof policyFor>, paths: string[]) {
		for (const path of paths) {
			expect(policy.allowReadRoots).toContain(path);
			expect(policy.allowWriteRoots).not.toContain(path);
		}
	}

	it("reads Scoop shims, apps and only the Scoop config without SCOOP", async () => {
		const shims = join(home, "scoop", "shims");
		const paths = [shims, join(home, "scoop", "apps"), join(home, ".config", "scoop")];
		await directories(...paths, join(home, ".config", "mise"));
		const policy = policyFor({ PATH: shims });
		expectReadOnly(policy, paths);
		expect(policy.allowReadRoots).not.toContain(join(home, ".config"));
		expect(policy.allowReadRoots).not.toContain(join(home, ".config", "mise"));
	});

	it("pins the original mise installation and config while isolating writable directories", async () => {
		const local = join(home, "AppData", "Local");
		const data = join(local, "mise");
		const config = join(home, ".config", "mise");
		const shims = join(data, "shims");
		const paths = [shims, join(data, "installs"), config];
		await directories(...paths);
		const env = { USERPROFILE: home, LOCALAPPDATA: local, APPDATA: join(home, "AppData", "Roaming"), PATH: shims };
		const policy = policyFor(env);
		expectReadOnly(policy, paths);
		const info = collectWindowsToolchainInfo(env, policy.denyReadRoots);
		const args = buildWindowsSandboxEnvArgs(env, policy.tempRoot, undefined, info);
		expect(args[0]).toBe("--clear-env");
		for (const [key, value] of Object.entries({
			MISE_DATA_DIR: data,
			MISE_CONFIG_DIR: config,
			LOCALAPPDATA: join(tempRoot, "localappdata"),
			APPDATA: join(tempRoot, "appdata"),
			XDG_CACHE_HOME: join(tempRoot, "cache"),
			XDG_STATE_HOME: join(tempRoot, "state"),
			MISE_CACHE_DIR: join(tempRoot, "cache", "mise"),
			MISE_STATE_DIR: join(tempRoot, "state", "mise"),
			TEMP: tempRoot,
			TMP: tempRoot,
			ASTRAVIA_WINDOWS_SANDBOX: "1",
		})) {
			expect(args.filter((arg) => arg.startsWith(`${key}=`))).toEqual([`${key}=${value}`]);
			expect(args[args.indexOf(`${key}=${value}`) - 1]).toBe("--env");
		}
	});

	it("follows Volta, pyenv-win and WinGet entry points to their read-only tools", async () => {
		const volta = join(home, "Volta");
		const pyenv = join(home, "pyenv-win");
		const winget = join(home, "WinGet");
		const entries = [join(volta, "bin"), join(pyenv, "shims"), join(winget, "Links")];
		const paths = [...entries, join(volta, "tools"), join(pyenv, "versions"), join(winget, "Packages")];
		await directories(...paths);
		const env = { PATH: entries.join(delimiter), USERPROFILE: home };
		const policy = policyFor(env);
		expectReadOnly(policy, paths);
		const info = collectWindowsToolchainInfo(env, policy.denyReadRoots);
		expect(buildWindowsSandboxEnvArgs(env, tempRoot, undefined, info)).toContain(`VOLTA_HOME=${volta}`);
	});

	it("honors explicit locations without PATH and never overrides them with inferred values", async () => {
		const env = {
			SCOOP: join(root, "scoop"),
			SCOOP_GLOBAL: join(root, "global"),
			MISE_DATA_DIR: join(root, "data"),
			MISE_CONFIG_DIR: join(root, "config"),
			VOLTA_HOME: join(root, "volta"),
		};
		const paths = [
			join(env.SCOOP, "shims"),
			join(env.SCOOP, "apps"),
			join(env.SCOOP_GLOBAL, "apps"),
			join(env.MISE_DATA_DIR, "shims"),
			join(env.MISE_DATA_DIR, "installs"),
			env.MISE_CONFIG_DIR,
			join(env.VOLTA_HOME, "bin"),
			join(env.VOLTA_HOME, "tools"),
		];
		const defaultConfig = join(home, ".config", "mise");
		await directories(...paths, defaultConfig);
		const policy = policyFor(env);
		expectReadOnly(policy, paths);
		expect(policy.allowReadRoots).not.toContain(defaultConfig);
		expect(policy.allowReadRoots).not.toContain(env.MISE_DATA_DIR);
		const args = buildWindowsSandboxEnvArgs(env, tempRoot, undefined, {
			detectedMiseDataDir: home,
			detectedMiseConfigDir: home,
			detectedVoltaHome: home,
		});
		for (const [key, value] of Object.entries(env)) {
			expect(args.filter((arg) => arg.startsWith(`${key}=`))).toEqual([`${key}=${value}`]);
		}
		expect(args.some((arg) => arg.startsWith("PATH="))).toBe(false);
	});

	it("finds default mise data from explicit config and supports an empty custom data directory", async () => {
		const local = join(home, "local");
		const data = join(local, "mise");
		const config = join(home, "config");
		const custom = join(home, "custom");
		const paths = [join(data, "installs"), join(data, "shims"), config];
		await directories(...paths, custom);
		const env = { LOCALAPPDATA: local, MISE_CONFIG_DIR: config };
		expectReadOnly(policyFor(env), paths);
		expect(collectWindowsToolchainInfo(env, []).detectedMiseDataDir).toBe(data);
		expectReadOnly(policyFor({ ...env, MISE_DATA_DIR: custom }), [custom, config]);
	});

	it("excludes broad roots, system trees and sensitive paths while keeping System32", async ({ onTestFinished }) => {
		vi.stubEnv("USERPROFILE", home);
		vi.stubEnv("HOME", home);
		onTestFinished(() => {
			vi.unstubAllEnvs();
		});
		const env = {
			APPDATA: join(home, "AppData", "Roaming"),
			LOCALAPPDATA: join(home, "AppData", "Local"),
			SystemRoot: join(root, "Windows"),
			ProgramFiles: join(root, "Program Files"),
			"ProgramFiles(x86)": join(root, "Program Files (x86)"),
			ProgramData: join(root, "ProgramData"),
		};
		const system32 = join(env.SystemRoot, "System32");
		const blocked = [
			home,
			...Object.values(env),
			join(system32, "Wbem"),
			join(env.ProgramFiles, "SomeTool"),
			join(env["ProgramFiles(x86)"], "bin"),
			join(env.ProgramData, "tools"),
			join(home, ".ssh"),
			join(home, ".aws", "bin"),
			join(env.APPDATA, "Astravia"),
			join(env.APPDATA, "Astravia", "shims"),
		];
		const safe = join(home, ".ssh-tools");
		await directories(...blocked, safe, join(env.APPDATA, "Astravia", "apps"));
		blocked.push(parse(root).root);
		const policy = policyFor({ ...env, PATH: [...blocked, safe].join(delimiter) });
		for (const path of blocked) expect(policy.allowReadRoots).not.toContain(path);
		expect(policy.allowReadRoots).not.toContain(join(env.APPDATA, "Astravia", "apps"));
		expectReadOnly(policy, [system32, safe]);
	});

	it("handles quoted Path entries, skips missing directories and forwards PATHEXT", async () => {
		const bin = join(home, "my tools", "bin");
		const missing = join(home, "missing", "shims");
		await directories(bin, join(home, "missing", "apps"));
		const env = { Path: [`  "${bin}"  `, "", missing, `"${bin}"`].join(delimiter), PathExt: ".EXE;.CMD" };
		const policy = policyFor(env);
		expect(policy.allowReadRoots.filter((path) => path === bin)).toHaveLength(1);
		expect(policy.allowReadRoots).not.toContain(missing);
		expect(policy.allowReadRoots).not.toContain(join(home, "missing", "apps"));
		const shim = join(tempRoot, "bin");
		const args = buildWindowsSandboxEnvArgs(env, tempRoot, shim);
		expect(args).toContain(`PATH=${shim}${delimiter}${env.Path}`);
		expect(args).toContain(`PATHEXT=${env.PathExt}`);
	});
});

describe("Windows sandbox network", () => {
	const options = {
		cwd: join(tmpdir(), "workspace"),
		shellCommandPath: join(tmpdir(), "shell", "pwsh.exe"),
		tempRoot: join(tmpdir(), "temp"),
		env: {},
	};

	it("keeps the sandbox offline by default", () => {
		const policy = buildWindowsSandboxPolicy(options);

		expect(buildWindowsSandboxPolicyArgs(policy)).toEqual(["--policy", "workspace-write", "--network", "none"]);
	});

	it("asks the sandbox host for an online identity only for a command granted network", () => {
		const offline = buildWindowsSandboxPolicy(options);
		const online = buildWindowsSandboxPolicy({
			...options,
			grant: { allowReadRoots: [], allowWriteRoots: [], escalation: "network" },
		});

		expect(buildWindowsSandboxPolicyArgs(online)).toEqual([
			"--policy",
			'{"type":"workspace-write","network_access":true}',
			"--network",
			"default",
		]);
		expect({ ...online, allowNetwork: false }).toEqual(offline);
	});
});
