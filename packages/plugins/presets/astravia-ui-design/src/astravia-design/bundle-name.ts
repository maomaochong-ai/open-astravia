import type { PluginFsApi } from "@astravia-org/plugin-sdk";

/**
 * 设计包目录的后缀。
 *
 * 一个设计 = 一个 `x.astd/` 目录（`design.json` + `frames/*.tsx` + `theme.css`）。后缀就是
 * 本仓的品牌缩写：早先用的是 `.astravia-design`，写进路径里太长，且在侧边栏、文件树、
 * 分享文件名里反复占位。
 *
 * 改名只对外层目录生效，**包内的协议常量不动**：`design.json` 里 `type: "astravia-design"`
 * 是文件格式标识，跟着目录名一起改等于把既有设计判成「不是设计」。
 */
export const DESIGN_BUNDLE_EXT = ".astd";

/** 改名前的后缀：仍要能读，并在第一次遇到时就地改成 {@link DESIGN_BUNDLE_EXT}。 */
export const LEGACY_DESIGN_BUNDLE_EXT = ".astravia-design";

/** 两种后缀，新的在前（列表排序、提示文案都跟这个顺序）。 */
export const DESIGN_BUNDLE_EXTS = [DESIGN_BUNDLE_EXT, LEGACY_DESIGN_BUNDLE_EXT] as const;

/** 该路径是不是一个设计包目录（按后缀判断，不碰磁盘）。 */
export function isDesignBundlePath(path: string): boolean {
	return DESIGN_BUNDLE_EXTS.some((ext) => path.endsWith(ext));
}

export function isLegacyDesignBundlePath(path: string): boolean {
	return path.endsWith(LEGACY_DESIGN_BUNDLE_EXT);
}

/**
 * 去掉后缀的目录名，也就是这份设计的名字。两种后缀都认——老设计在没有被扫到之前，
 * 名字仍然是它自己。
 */
export function designBaseNameOf(path: string): string {
	for (const ext of DESIGN_BUNDLE_EXTS) {
		if (path.endsWith(ext)) return (path.split("/").pop() ?? path).slice(0, -ext.length);
	}
	return path.split("/").pop() ?? path;
}

/** 把任意路径（含旧后缀）换成新后缀的形式；已经是新的就原样返回。 */
export function canonicalDesignBundlePath(path: string): string {
	if (!isLegacyDesignBundlePath(path)) return path;
	return `${path.slice(0, -LEGACY_DESIGN_BUNDLE_EXT.length)}${DESIGN_BUNDLE_EXT}`;
}

/** `baseDir/name.astd`。 */
export function designBundlePathOf(baseDir: string, name: string): string {
	return `${baseDir.replace(/[\\/]+$/, "")}/${name}${DESIGN_BUNDLE_EXT}`;
}

/**
 * 一次性迁移：把老后缀的目录改名成新后缀。
 *
 * 只在真的遇到时做（扫描到设计那一刻），不做全盘遍历：工作区可能有成百上千个目录，
 * 每次打开画布都扫一遍不划算。改名是**幂等**的：目标已存在（用户自己复制过来一份）、
 * 路径不存在、宿主改名失败，都返回 null，由调用方继续用旧路径——读得动比改名重要。
 *
 * 返回迁移后的新路径；没迁移成功返回 null。
 */
export async function migrateLegacyDesignBundle(fs: PluginFsApi, legacyPath: string): Promise<string | null> {
	if (!isLegacyDesignBundlePath(legacyPath)) return null;
	const target = canonicalDesignBundlePath(legacyPath);
	try {
		// 目标已在（上一次迁移停在中途、或用户另外放了一份）：不动磁盘，直接把新路径当结果。
		if (await fs.stat(target)) return target;
	} catch {
		// stat 不可用：继续按改名走，失败再算。
	}
	try {
		// `rename` 是改名（不是移进目录）；目标已在时上面已返回，这里只管搬。
		await fs.rename(legacyPath, target);
	} catch {
		return null;
	}
	// 宿主的 rename 在没有符号链接权限时是「复制 + 删除」，中途失败（例如 `node_modules`
	// 被占用）会留下一个只有部分文件的 `x.astd`，而原目录还在。那个残包会遮住原件（读取优先
	// 新后缀），所以发现原件还在就把残包清掉，宁可继续用旧路径。
	if ((await fs.stat(legacyPath).catch(() => null)) !== null) {
		await fs.delete(target).catch(() => undefined);
		return null;
	}
	return target;
}
