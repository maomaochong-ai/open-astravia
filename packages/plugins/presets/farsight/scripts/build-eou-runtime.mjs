// 构建 LiveKit EOU host-node 侧车运行时归档：打包侧车脚本与目标平台的 onnxruntime-node 原生库，
// 输出 zip 与 SHA-256，供 plugin.json#providers.services 锁定时使用。
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const packageDir = join(here, "..");
const repoRoot = join(packageDir, "..", "..", "..", "..");
const requireFromDesktop = createRequire(join(repoRoot, "apps", "desktop", "package.json"));
const AdmZip = requireFromDesktop("adm-zip");

const SERVICE_VERSION = "1.0.0";
const ORT_VERSION = "1.31.1";
const SUPPORTED_PLATFORMS = ["win32-x64", "win32-arm64", "darwin-arm64", "linux-x64", "linux-arm64"];
const SOURCE_FILES = ["server.mjs", "runner.mjs", "eou-core.mjs", "qwen-tokenizer.mjs"];

function parseArgs(argv) {
	const args = {};
	for (let index = 0; index < argv.length; index++) {
		if (argv[index] === "--platform") args.platform = argv[++index];
		else if (argv[index] === "--output") args.output = argv[++index];
	}
	return args;
}

function currentPlatform() {
	return `${process.platform}-${process.arch}`;
}

function sha256(buffer) {
	return createHash("sha256").update(buffer).digest("hex");
}

async function ensureOrtInstall(cacheRoot) {
	const packageJsonPath = join(cacheRoot, "node_modules", "onnxruntime-node", "package.json");
	try {
		await stat(packageJsonPath);
		return;
	} catch {
		// 需要首次安装。
	}
	await mkdir(cacheRoot, { recursive: true });
	const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
	execFileSync(
		npmCommand,
		[
			"install",
			"--prefix",
			cacheRoot,
			"--omit=dev",
			"--no-audit",
			"--no-fund",
			"--ignore-scripts",
			`onnxruntime-node@${ORT_VERSION}`,
		],
		{ stdio: "inherit", shell: process.platform === "win32" },
	);
}

async function copyFiltered(source, destination, skip) {
	await mkdir(destination, { recursive: true });
	const entries = await readdir(source, { withFileTypes: true });
	for (const entry of entries) {
		const from = join(source, entry.name);
		const to = join(destination, entry.name);
		if (skip(from, entry)) continue;
		if (entry.isDirectory()) await copyFiltered(from, to, skip);
		else if (entry.isFile()) await cp(from, to);
	}
}

async function main() {
	const args = parseArgs(process.argv.slice(2));
	const platform = args.platform ?? currentPlatform();
	if (!SUPPORTED_PLATFORMS.includes(platform)) {
		throw new Error(`不支持的平台 ${platform}；可选：${SUPPORTED_PLATFORMS.join(", ")}`);
	}
	const [nodeOs, nodeArch] = platform.split("-");
	const cacheRoot = join(packageDir, ".cache", "ort-node", ORT_VERSION);
	await ensureOrtInstall(cacheRoot);

	const stagingRoot = join(packageDir, ".cache", `eou-runtime-${platform}`);
	await rm(stagingRoot, { recursive: true, force: true });
	await mkdir(stagingRoot, { recursive: true });
	for (const file of SOURCE_FILES) {
		await cp(join(packageDir, "service", "eou", file), join(stagingRoot, file));
	}
	await writeFile(
		join(stagingRoot, "package.json"),
		JSON.stringify({ name: "farsight-eou-runtime", version: SERVICE_VERSION, private: true, type: "module" }, null, 2),
	);

	const sourceNodeModules = join(cacheRoot, "node_modules");
	const targetNodeModules = join(stagingRoot, "node_modules");
	await copyFiltered(sourceNodeModules, targetNodeModules, (from, entry) => {
		// onnxruntime-node 包携带全平台二进制，只保留目标平台目录以控制归档体积。
		const normalized = from.replace(/\\/g, "/");
		const marker = "/onnxruntime-node/bin/napi-v6/";
		const index = normalized.indexOf(marker);
		if (index < 0) return false;
		const rest = normalized.slice(index + marker.length);
		const segments = rest.split("/");
		if (entry.isDirectory() && segments.length === 1) {
			return segments[0] !== nodeOs;
		}
		if (entry.isDirectory() && segments.length === 2) {
			return segments[0] === nodeOs && segments[1] !== nodeArch;
		}
		return false;
	});

	const zip = new AdmZip();
	zip.addLocalFolder(stagingRoot);
	const outputPath =
		args.output ?? join(packageDir, "release", "services", `farsight-eou-${SERVICE_VERSION}-${platform}.zip`);
	await mkdir(dirname(outputPath), { recursive: true });
	await zip.writeZipPromise(outputPath, { overwrite: true });
	const buffer = await readFile(outputPath);
	console.log(
		JSON.stringify({
			service: "livekit-eou",
			version: SERVICE_VERSION,
			platform,
			file: outputPath,
			bytes: buffer.length,
			sha256: sha256(buffer),
		}),
	);
}

await main();
