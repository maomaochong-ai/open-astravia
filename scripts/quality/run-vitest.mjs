/**
 * Run Vitest with a supported Node.js runtime.
 *
 * Bun on Windows cannot host Vitest workers: the default forks pool dies with
 * `File URL path must be an absolute path`, and threads/vmThreads die with
 * `port.addListener is not a function`. Launch Vitest through this script
 * (or a package `test` script that calls it) so workers inherit Node, not Bun.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { availableParallelism } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(scriptDir, "..", "..");
const vitestEntry = join(repoRoot, "node_modules", "vitest", "vitest.mjs");
const minimumNodeMajor = 20;
const DEFAULT_LOCAL_MAX_WORKERS_CAP = 4;
const VITEST_SUBCOMMANDS = new Set(["run", "watch", "dev", "bench", "list", "related"]);

function hasExplicitConcurrencyFlag(argv) {
	for (const arg of argv) {
		if (arg === "--") break;
		if (
			arg === "--maxWorkers" ||
			arg === "--max-workers" ||
			arg.startsWith("--maxWorkers=") ||
			arg.startsWith("--max-workers=") ||
			arg === "--no-file-parallelism" ||
			arg === "--fileParallelism=false" ||
			arg === "--file-parallelism=false" ||
			arg === "--singleThread" ||
			arg === "--single-thread"
		) {
			return true;
		}
	}
	return false;
}

function isCiEnvironment(env) {
	const value = env?.CI;
	if (!value) return false;
	const normalized = String(value).trim().toLowerCase();
	return normalized !== "" && normalized !== "0" && normalized !== "false";
}

export function resolveDefaultMaxWorkers(env = process.env, cpuCount = availableParallelism()) {
	const override = env?.ASTRAVIA_VITEST_MAX_WORKERS?.trim();
	if (override) {
		if (/^(?:auto|unlimited|0)$/i.test(override)) return undefined;
		if (/^[1-9]\d*$/.test(override)) return Number.parseInt(override, 10);
	}
	if (isCiEnvironment(env)) return undefined;
	const normalizedCpu = Number.isFinite(cpuCount) && cpuCount >= 1 ? Math.floor(cpuCount) : 4;
	return Math.min(DEFAULT_LOCAL_MAX_WORKERS_CAP, Math.max(1, Math.floor(normalizedCpu / 2)));
}

export function resolveVitestArgs(argv, env = process.env, cpuCount = availableParallelism()) {
	const args = [...argv];
	if (hasExplicitConcurrencyFlag(args)) return args;
	const maxWorkers = resolveDefaultMaxWorkers(env, cpuCount);
	if (maxWorkers === undefined) return args;
	const flag = `--maxWorkers=${maxWorkers}`;
	if (args.length > 0 && VITEST_SUBCOMMANDS.has(args[0])) {
		return [args[0], flag, ...args.slice(1)];
	}
	return [flag, ...args];
}

function versionOf(command) {
	try {
		const output = execFileSync(command, ["--version"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
		const match = output.trim().match(/v?(\d+)(?:\.|$)/);
		return match ? Number(match[1]) : undefined;
	} catch {
		return undefined;
	}
}

function candidateNodeCommands() {
	if (process.env.ASTRAVIA_TEST_NODE) return [process.env.ASTRAVIA_TEST_NODE];
	const candidates = ["node"];
	if (process.platform === "win32") {
		if (process.env.ProgramFiles) candidates.push(join(process.env.ProgramFiles, "nodejs", "node.exe"));
		if (process.env.LOCALAPPDATA) candidates.push(join(process.env.LOCALAPPDATA, "Programs", "nodejs", "node.exe"));
	} else {
		candidates.push("/usr/local/bin/node", "/usr/bin/node");
	}
	return candidates;
}

function findNode() {
	for (const candidate of candidateNodeCommands()) {
		if (candidate !== "node" && !existsSync(candidate)) continue;
		const major = versionOf(candidate);
		if (major !== undefined && major >= minimumNodeMajor) return candidate;
	}
	throw new Error(
		`Vitest requires Node.js ${minimumNodeMajor}+. Node was not found. ` +
			"Install Node.js or set ASTRAVIA_TEST_NODE to the absolute path of node executable.",
	);
}

function isDirectRun() {
	return Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isDirectRun()) {
	if (!existsSync(vitestEntry)) {
		throw new Error(`Vitest entry was not found at ${vitestEntry}. Run bun install first.`);
	}

	const vitestArgs = resolveVitestArgs(process.argv.slice(2));
	const result = spawnSync(findNode(), [vitestEntry, ...vitestArgs], {
		cwd: process.cwd(),
		env: process.env,
		stdio: "inherit",
		shell: false,
	});

	if (result.error) throw result.error;
	process.exit(result.status ?? 1);
}
