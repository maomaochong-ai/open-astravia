#!/usr/bin/env node
/**
 * 找出 node_modules 里「同一个包、同一个版本、多份实体副本」。
 *
 * bun 装出来的布局是：`node_modules/<pkg>` 是指向 `.bun/<pkg>@<ver>/node_modules/<pkg>`
 * 的链接，全仓每个版本只有一份真实文件。混进 npm 之后（`npm install` 会把包展开成真实
 * 目录）同一个版本就会有两份实体：两份 React 各自初始化 hook dispatcher，渲染时报
 * `Invalid hook call`；两份 vite/rollup 的 `.d.ts` 让类型看似相同却互不兼容。
 *
 * 这类问题靠人眼在报错里猜不出来，所以做成机械检查：只报告「同版本多实体」，链接不算副本。
 *
 * 用法：
 *   node scripts/quality/check-single-package-instances.mjs            # 全仓
 *   node scripts/quality/check-single-package-instances.mjs --json      # 机器可读
 *   node scripts/quality/check-single-package-instances.mjs --fix       # 把非 store 副本改成指向 store 的链接
 */
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const repoRoot = resolve(import.meta.dirname, "..", "..");

function isDir(path) {
	try {
		return lstatSync(path).isDirectory();
	} catch {
		return false;
	}
}

function isLink(path) {
	try {
		return lstatSync(path).isSymbolicLink();
	} catch {
		return false;
	}
}

function packageVersionAt(packageJsonPath) {
	try {
		return JSON.parse(readFileSync(packageJsonPath, "utf8")).version ?? null;
	} catch {
		return null;
	}
}

/** 逐个 node_modules 目录收集 `<pkg>@<ver>` → 实体路径。 */
function collectInstances(nodeModulesDir, instances) {
	if (!isDir(nodeModulesDir)) return;
	let entries;
	try {
		entries = readdirSync(nodeModulesDir, { withFileTypes: true });
	} catch {
		return;
	}
	const visit = (name, dirPath) => {
		const manifest = join(dirPath, "package.json");
		if (!existsSync(manifest)) return;
		const version = packageVersionAt(manifest);
		if (!version) return;
		const key = `${name}@${version}`;
		const list = instances.get(key) ?? [];
		list.push({ dirPath });
		instances.set(key, list);
	};
	for (const entry of entries) {
		if (entry.name === ".bin" || entry.name === ".bun" || entry.name === ".cache") continue;
		const entryPath = join(nodeModulesDir, entry.name);
		if (entry.name.startsWith("@")) {
			let scoped;
			try {
				scoped = readdirSync(entryPath, { withFileTypes: true });
			} catch {
				continue;
			}
			for (const child of scoped) visit(`${entry.name}/${child.name}`, join(entryPath, child.name));
			continue;
		}
		if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
		visit(entry.name, entryPath);
	}
}

function candidateNodeModulesDirs() {
	const dirs = [join(repoRoot, "node_modules")];
	for (const group of ["apps", "packages"]) {
		const groupDir = join(repoRoot, group);
		if (!isDir(groupDir)) continue;
		for (const entry of readdirSync(groupDir, { withFileTypes: true })) {
			if (!entry.isDirectory()) continue;
			dirs.push(join(groupDir, entry.name, "node_modules"));
			// packages/plugins/{presets,externals}/* 还有一层
			if (group === "packages") {
				for (const nested of ["presets", "externals"]) {
					const nestedDir = join(groupDir, entry.name, nested);
					if (!isDir(nestedDir)) continue;
					for (const inner of readdirSync(nestedDir, { withFileTypes: true })) {
						if (inner.isDirectory()) dirs.push(join(nestedDir, inner.name, "node_modules"));
					}
				}
			}
		}
	}
	return dirs;
}

export function findDuplicateInstances() {
	const instances = new Map();
	for (const dir of candidateNodeModulesDirs()) collectInstances(dir, instances);
	const duplicates = [];
	for (const [key, list] of instances) {
		// 同一个版本的实体不止一份。链接必须归一到真实路径：`node_modules/<pkg>` 通常是指向
		// `.bun/<pkg>@<ver>` 的链接，不解析就会把「一份文件的多个入口」误报成多份实体。
		const distinct = new Map();
		for (const item of list) {
			let real;
			try {
				real = realpathSync(item.dirPath);
			} catch {
				continue;
			}
			if (!distinct.has(real)) distinct.set(real, item);
		}
		if (distinct.size < 2) continue;
		const paths = [...distinct.keys()].map((path) => relative(repoRoot, path).replaceAll("\\", "/"));
		// 全在 store 里但哈希不同 = bun 按 peer 依赖集合分的变体（`@xyflow/react`、`motion`…），
		// 那是它的正常布局，不是副本。只有「store 外又多出一份实体」才是要清的问题。
		if (paths.every((path) => path.split("/").includes(".bun"))) continue;
		const [name, version] = key.split(/@(?=[^@]+$)/);
		duplicates.push({ name, version, paths });
	}
	return duplicates.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * 删掉不在 `.bun` store 里的实体副本，交给 `bun install` 重建链接。
 *
 * 不在原地建链接：链接目标与 store 目录命名由 bun 算，手工拼的下次 install 会被当成
 * 「多余的东西」。bun 的 store 里每份包都在，删完跑一次 `bun install` 就会补回成链接。
 *
 * 先整目录改名再删：`rmSync` 遇到被进程占着的文件会删到一半就报错，留下一个缺
 * `package.json` 的半截包（解析得到目录、拿不到类型），比留着副本更难查。改名是原子的，
 * 失败时什么都不会变；成功之后再删就与占用无关了。
 */
export function repairDuplicates(duplicates) {
	const removed = [];
	const skipped = [];
	for (const entry of duplicates) {
		for (const path of entry.paths) {
			if (path.split("/").includes(".bun")) continue;
			const abs = join(repoRoot, path);
			if (isLink(abs)) continue;
			const grave = `${abs}.replace-pending`;
			try {
				if (existsSync(grave)) rmSync(grave, { recursive: true, force: true });
				renameSync(abs, grave);
			} catch {
				skipped.push({ path, reason: "locked or permission denied" });
				continue;
			}
			try {
				rmSync(grave, { recursive: true, force: true });
			} catch {
				// 已改名、原件已不在位；残骸下次跑会先清掉，不影响 bun install 重建。
				skipped.push({ path: `${path}.replace-pending`, reason: "staged for cleanup" });
			}
			removed.push(path);
		}
	}
	return { removed, skipped };
}

function main() {
	const json = process.argv.includes("--json");
	const fix = process.argv.includes("--fix");
	const duplicates = findDuplicateInstances();
	if (fix && duplicates.length > 0) {
		const { removed, skipped } = repairDuplicates(duplicates);
		if (json) {
			process.stdout.write(`${JSON.stringify({ removed, skipped }, null, 2)}\n`);
			return;
		}
		if (removed.length > 0) {
			console.log(`[package-instances] 删了 ${removed.length} 份多余副本，接着跑 bun install 重建布局`);
		}
		if (skipped.length > 0) {
			for (const entry of skipped)
				console.error(`[package-instances] 跳过：${entry.path ?? entry.name}（${entry.reason}）`);
		}
		return;
	}
	if (json) {
		process.stdout.write(`${JSON.stringify(duplicates, null, 2)}\n`);
		return;
	}
	if (duplicates.length === 0) {
		console.log("[package-instances] ok（每个包每个版本只有一份实体）");
		return;
	}
	console.error(`[package-instances] 发现 ${duplicates.length} 个包有同版本多实体副本：`);
	for (const entry of duplicates) {
		console.error(`  ${entry.name}@${entry.version}`);
		for (const path of entry.paths) console.error(`    - ${path}`);
	}
	console.error("\n修复：node scripts/quality/check-single-package-instances.mjs --fix（或 bun install 重建布局）");
	process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
