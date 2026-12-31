import {
	cpSync,
	existsSync,
	lstatSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

// bun 在创建不了 symlink 的机器上（Windows 没开开发者模式就是这样）会把 workspace 包
// "复制"进 node_modules。复制品是快照：它不跟随 packages/* 的源码变化，于是 dev 壳拿旧
// 代码渲染，症状是界面报「模块缺少某个导出」或改动完全不生效，而 bun install 认为依赖没变。
// bun.lock 里写的是 workspace:*，链接才是预期布局，这里把复制品换回去。
//
// 但有些卷（例如挂载方式受限的 Windows 数据盘）根本穿越不了 junction：建得出来，stat 却报
// ERROR_UNTRUSTED_MOUNT_POINT(448)/UNKNOWN，Node 与 cmd 都进不去。这种情况下链接等于把包
// 弄丢，Vite 连 @astravia-org/theme-ui/* 都解析不到，渲染层只能画「模块缺少导出」的错误页。
// 所以先探测一次，不可穿越就改用实体副本，并用源码指纹保证副本不陈旧。
//
// 调用点有三个：根 package.json 的 postinstall（每次 install 后）、dev 启动前的自检，
// 以及 scripts/dev/workspace-links.mjs 自己的 CLI。

const COPY_SKIP = new Set(["node_modules", ".git", ".vite"]);
const STAMP_NAME = ".astravia-workspace-stamp";

function expandWorkspace(repoRoot, pattern) {
	if (!pattern.endsWith("/*")) return [pattern];
	const parent = pattern.slice(0, -2);
	const entries = readdirSync(join(repoRoot, parent), { withFileTypes: true });
	return entries
		.filter((entry) => entry.isDirectory())
		.map((entry) => `${parent}/${entry.name}`)
		.sort();
}

export function listWorkspacePackages(repoRoot) {
	if (!existsSync(join(repoRoot, "package.json"))) return [];
	const rootManifest = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
	const packages = [];
	for (const pattern of rootManifest.workspaces ?? []) {
		let workspaceDirs;
		try {
			workspaceDirs = expandWorkspace(repoRoot, pattern);
		} catch {
			continue;
		}
		for (const workspaceDir of workspaceDirs) {
			const manifestPath = join(repoRoot, workspaceDir, "package.json");
			if (!existsSync(manifestPath)) continue;
			const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
			if (manifest.name) packages.push({ name: manifest.name, dir: join(repoRoot, workspaceDir) });
		}
	}
	return packages;
}

function listNodeModulesRoots(repoRoot) {
	const roots = [];
	if (existsSync(join(repoRoot, "node_modules"))) roots.push(join(repoRoot, "node_modules"));
	const appsDir = join(repoRoot, "apps");
	if (!existsSync(appsDir)) return roots;
	for (const app of readdirSync(appsDir, { withFileTypes: true })) {
		if (!app.isDirectory()) continue;
		const nodeModules = join(appsDir, app.name, "node_modules");
		if (existsSync(nodeModules)) roots.push(nodeModules);
	}
	return roots;
}

function isTraversableDirectory(path) {
	try {
		return statSync(path).isDirectory();
	} catch {
		return false;
	}
}

/**
 * 探测本机能否穿越目录链接。建得出链接不代表能进去，必须真的 stat 一次。
 */
export function canTraverseJunctions(repoRoot) {
	const probe = join(repoRoot, "node_modules", ".astravia-link-probe");
	const cleanup = () => {
		try {
			rmSync(probe, { recursive: true, force: true });
		} catch {}
	};
	cleanup();
	try {
		mkdirSync(dirname(probe), { recursive: true });
		symlinkSync(repoRoot, probe, process.platform === "win32" ? "junction" : "dir");
		return isTraversableDirectory(probe);
	} catch {
		return false;
	} finally {
		cleanup();
	}
}

function newestMtimeMs(dir) {
	let newest = 0;
	const walk = (current) => {
		let entries;
		try {
			entries = readdirSync(current, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			if (COPY_SKIP.has(entry.name)) continue;
			const path = join(current, entry.name);
			if (entry.isDirectory()) {
				walk(path);
				continue;
			}
			try {
				const mtime = statSync(path).mtimeMs;
				if (mtime > newest) newest = mtime;
			} catch {}
		}
	};
	walk(dir);
	return newest;
}

function readStamp(installedPath) {
	try {
		return readFileSync(join(installedPath, STAMP_NAME), "utf8").trim();
	} catch {
		return null;
	}
}

function copyWorkspace(workspace, installedPath) {
	const stamp = String(newestMtimeMs(workspace.dir));
	if (readStamp(installedPath) === stamp) return false;
	rmSync(installedPath, { recursive: true, force: true });
	mkdirSync(dirname(installedPath), { recursive: true });
	cpSync(workspace.dir, installedPath, {
		recursive: true,
		dereference: false,
		filter: (src) => !COPY_SKIP.has(basename(src)),
	});
	writeFileSync(join(installedPath, STAMP_NAME), `${stamp}\n`, "utf8");
	return true;
}

/**
 * @returns {string[]} 被修好的安装路径
 */
export function repairWorkspaceLinks(repoRoot) {
	const packages = listWorkspacePackages(repoRoot);
	if (packages.length === 0) return [];
	const roots = listNodeModulesRoots(repoRoot);
	if (roots.length === 0) return [];
	const useLinks = canTraverseJunctions(repoRoot);
	const repaired = [];
	for (const nodeModules of roots) {
		for (const workspacePackage of packages) {
			const installedPath = join(nodeModules, workspacePackage.name);
			const stats = lstatSync(installedPath, { throwIfNoEntry: false });
			if (!stats) continue;
			if (stats.isSymbolicLink()) {
				// 能进去还不够：并行工作副本/旧安装可能把链接指向仓库外的另一份源码。
				// 只有链接真实指向当前 workspace 目录时才算布局正常。
				if (isTraversableDirectory(installedPath)) {
					try {
						const target = realpathSync(installedPath);
						const expected = realpathSync(workspacePackage.dir);
						const same = process.platform === "win32" ? target.toLowerCase() === expected.toLowerCase() : target === expected;
						if (same) continue;
					} catch {
						// 链接无法解析时按旧布局处理。
					}
				}
			} else if (!stats.isDirectory()) {
				continue;
			}
			if (useLinks) {
				rmSync(installedPath, { recursive: true, force: true });
				mkdirSync(dirname(installedPath), { recursive: true });
				symlinkSync(workspacePackage.dir, installedPath, process.platform === "win32" ? "junction" : "dir");
				repaired.push(installedPath);
				continue;
			}
			if (copyWorkspace(workspacePackage, installedPath)) repaired.push(installedPath);
		}
	}
	return repaired;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
	const repoRoot = join(import.meta.dirname, "..", "..");
	const repaired = repairWorkspaceLinks(repoRoot);
	const mode = canTraverseJunctions(repoRoot) ? "链接" : "实体副本（本卷无法穿越目录链接）";
	if (repaired.length > 0) {
		console.log(`[workspace-links] 把 ${repaired.length} 个被复制成实体目录的 workspace 包改回${mode}`);
	} else {
		console.log(`[workspace-links] workspace 布局正常（${mode}）`);
	}
}
