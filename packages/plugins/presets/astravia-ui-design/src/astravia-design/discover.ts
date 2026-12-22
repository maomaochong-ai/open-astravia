import type { PluginFsApi, PluginFsFileRef } from "@astravia-org/plugin-sdk";
import {
	DESIGN_BUNDLE_EXTS,
	isLegacyDesignBundlePath,
	LEGACY_DESIGN_BUNDLE_EXT,
	migrateLegacyDesignBundle,
} from "./bundle-name";
import { MANIFEST_FILE } from "./manifest-types";
import { migrateLegacyDesign } from "./migrate";

/** 一次扫描的结果：已是 v2 的设计包，以及还需要迁移的 v1 遗留条目。 */
export interface DiscoveredDesigns {
	/** `x.astd/` 目录路径（旧后缀的也按它报，迁移后即新路径）。 */
	bundles: string[];
	/** 仍是旧后缀目录、需要改名的那部分。 */
	legacyBundleDirs: string[];
	/** 仍是文件形态的 `x.astd` / `x.astravia-design`：可能是 v1 工作态，也可能是打包分享文件。 */
	legacyFiles: string[];
}

const BUNDLE_MANIFEST_SUFFIXES = DESIGN_BUNDLE_EXTS.map((ext) => `${ext}/${MANIFEST_FILE}`);
const LEGACY_BUNDLE_MANIFEST_SUFFIX = `${LEGACY_DESIGN_BUNDLE_EXT}/${MANIFEST_FILE}`;
/**
 * v1 旁挂目录里出现 manifest，只可能是上一次迁移停在了「manifest 已复制进旁挂目录」
 * 之后。若此时同名文件也已删掉（第 2 步做完、第 3 步没做），磁盘上就再没有任何
 * 叫这个名字的条目了——只按后缀找设计的扫描会彻底看不见它。
 *
 * 两种后缀都要认：v1 旁挂目录用的是当年的工作态后缀，`.astravia-design.d/`（改名
 * 之前）与 `.astd.d/`（改名之后）都可能留在磁盘上。
 */
const LEGACY_SIDECAR_MANIFEST_SUFFIXES = DESIGN_BUNDLE_EXTS.map((ext) => `${ext}.d/${MANIFEST_FILE}`);

/** 这个路径是否落在某个设计包内部（bundle 或 v1 旁挂目录）。 */
function insideDesign(relPath: string): boolean {
	return DESIGN_BUNDLE_EXTS.some((ext) => relPath.includes(`${ext}/`) || relPath.includes(`${ext}.d/`));
}

/**
 * 从递归文件列表里认出设计。宿主的递归列举只回文件，所以设计包这个**目录**靠它
 * 里面的 design.json 反推。
 */
export function pickDesignPaths(files: PluginFsFileRef[]): DiscoveredDesigns {
	const bundles: string[] = [];
	const legacyBundleDirs: string[] = [];
	const legacyFiles: string[] = [];
	/** 落单的旁挂目录推出来的同名路径，等确认没有同名条目后才算数。 */
	const orphanSidecars: string[] = [];
	for (const file of files) {
		const rel = file.relPath.replaceAll("\\", "/");
		const path = file.path.replaceAll("\\", "/");
		const matched = BUNDLE_MANIFEST_SUFFIXES.find((suffix) => rel.endsWith(suffix));
		if (matched) {
			const dir = path.slice(0, path.length - `/${MANIFEST_FILE}`.length);
			bundles.push(dir);
			if (rel.endsWith(LEGACY_BUNDLE_MANIFEST_SUFFIX)) legacyBundleDirs.push(dir);
			continue;
		}
		if (LEGACY_SIDECAR_MANIFEST_SUFFIXES.some((suffix) => rel.endsWith(suffix))) {
			// `…/x.astd.d/design.json` → `…/x.astd`
			orphanSidecars.push(path.slice(0, path.length - `.d/${MANIFEST_FILE}`.length));
			continue;
		}
		// 包内部的东西都是设计内容，不会自己又是一份设计。
		if (insideDesign(rel)) continue;
		if (DESIGN_BUNDLE_EXTS.some((ext) => file.name.endsWith(ext))) {
			legacyFiles.push(file.path);
		}
	}
	// 同名的设计包或 v1 文件还在，说明迁移没停在那个窗口里，旁挂目录交给正常路径处理。
	const claimed = new Set([...bundles, ...legacyFiles.map((path) => path.replaceAll("\\", "/"))]);
	for (const path of orphanSidecars) {
		if (!claimed.has(path)) legacyFiles.push(path);
	}
	return {
		bundles: bundles.sort(),
		legacyBundleDirs: [...new Set(legacyBundleDirs)].sort(),
		legacyFiles: [...new Set(legacyFiles)].sort(),
	};
}

/**
 * 扫出 scope 下所有设计包，顺带把遇到的旧形态就地迁移：
 *
 * - v1 遗留条目（旧后缀的**文件** / 旁挂目录）→ {@link migrateLegacyDesign}；
 * - 旧后缀的**目录**（`.astravia-design/`）→ 改名成 `.astd`（{@link migrateLegacyDesign 之外的
 *   一次性兼容改动}），失败就继续按旧路径报，读得动优先。
 *
 * 迁移失败的条目按「不是设计」处理——打包分享文件也叫 `.astd` / `.astravia-design`，它本来就不该出现
 * 在画布的设计列表里。
 */
export async function findAstraviaDesignFiles(fs: PluginFsApi, cwd: string): Promise<string[]> {
	let picked: DiscoveredDesigns;
	try {
		// 先按文件名精确找 design.json：宿主的上限按命中数计，大仓库里不会被无关文件
		// 挤掉设计包。v1 单文件设计没有 design.json，仍要全量列举才能发现并迁移它。
		const manifests = pickDesignPaths(await fs.listFilesRecursive(cwd, { names: [MANIFEST_FILE] }));
		const all = pickDesignPaths(await fs.listFilesRecursive(cwd));
		picked = {
			bundles: manifests.bundles,
			legacyBundleDirs: manifests.legacyBundleDirs,
			legacyFiles: [...new Set([...manifests.legacyFiles, ...all.legacyFiles])].sort(),
		};
	} catch {
		return [];
	}
	const found: string[] = [...picked.bundles];
	for (const legacy of picked.legacyFiles) {
		const migrated = await migrateLegacyDesign(fs, legacy).catch(() => false);
		if (migrated) found.push(legacy);
	}
	// v1 迁移出来的包目录也叫旧后缀：统一把仍是旧后缀的那些改成新后缀。
	const result: string[] = [];
	for (const path of found) {
		const migrated = isLegacyDesignBundlePath(path)
			? await migrateLegacyDesignBundle(fs, path).catch(() => null)
			: null;
		result.push(migrated ?? path);
	}
	return [...new Set(result)].sort();
}