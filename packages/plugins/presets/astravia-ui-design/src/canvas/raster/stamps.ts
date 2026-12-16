import type { PluginContext } from "@astravia-org/plugin-sdk";
import { classifySource, normalizeRelative } from "../../astravia-design/bundle-paths";

/**
 * frame 位图的源码指纹（stamp）。
 *
 * 位图落盘时记下截图那一刻的指纹，下次打开时指纹对得上就不重截：画布关着的时候 agent
 * 照样能改代码，所以「有缓存」不等于「是新的」，但「指纹相同」等于。
 *
 * 指纹只看 mtime：画布本来就在打开和每次目录变动时 stat 全部源文件（DesignCanvas 的
 * 重扫），再读内容做哈希是另一笔 I/O，而 mtime 变了内容却没变的代价只是多截一次。
 * 共享文件（theme.css、components/…）进每一帧的指纹：哪帧 import 了它要解析源码才知道，
 * 而基础层的截图已经便宜到可以全部重截。
 */

/** 指纹的格式版本：位图的截法变了（分块、倍率、出图脚本）时加一，让旧图全部作废。 */
export const RASTER_FORMAT_VERSION = 2;

/** 53 位的字符串哈希（cyrb53）：只用来比相等，碰撞代价是一帧图晚一版更新。 */
function hash(text: string): string {
	let h1 = 0xdeadbeef;
	let h2 = 0x41c6ce57;
	for (let i = 0; i < text.length; i += 1) {
		const code = text.charCodeAt(i);
		h1 = Math.imul(h1 ^ code, 2654435761);
		h2 = Math.imul(h2 ^ code, 1597334677);
	}
	h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
	h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
	return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** 按「相对路径 → mtime」算出每一帧的指纹。不属于任何源码的文件（产物、node_modules）不参与。 */
export function frameStamps(
	mtimes: ReadonlyMap<string, number>,
	frameIds: readonly string[],
): Map<string, string> {
	const shared: string[] = [];
	const own = new Map<string, string[]>();
	for (const [rel, mtime] of mtimes) {
		const impact = classifySource(rel);
		if (impact.kind === "none") continue;
		const line = `${rel}@${mtime}`;
		if (impact.kind === "shared") shared.push(line);
		else {
			const list = own.get(impact.frameId) ?? [];
			list.push(line);
			own.set(impact.frameId, list);
		}
	}
	const sharedPart = shared.sort().join("\n");
	const stamps = new Map<string, string>();
	for (const frameId of frameIds) {
		const ownPart = (own.get(frameId) ?? []).sort().join("\n");
		stamps.set(frameId, `${RASTER_FORMAT_VERSION}:${hash(`${sharedPart}\n--\n${ownPart}`)}`);
	}
	return stamps;
}

const STAT_CONCURRENCY = 12;

/**
 * stat 一遍设计目录里的源码，交回「相对路径 → mtime」。列目录失败或一个源文件都没列出来
 * 时交回 null：设计目录里至少有帧的源码，空的只能是这一回没读到（目录正被搬动、宿主忙），
 * 拿它算指纹的话每一帧都「变了」，整张画布白白重截一遍。
 */
export async function scanSourceMtimes(
	fs: Pick<PluginContext["fs"], "listFilesRecursive" | "stat">,
	root: string,
	cancelled: () => boolean,
): Promise<Map<string, number> | null> {
	const files = await fs.listFilesRecursive(root).catch(() => null);
	if (!files || cancelled()) return null;
	const targets: { path: string; rel: string }[] = [];
	for (const file of files) {
		const rel = normalizeRelative(file.relPath);
		if (classifySource(rel).kind !== "none") targets.push({ path: file.path, rel });
	}
	if (targets.length === 0) return null;
	const mtimes = new Map<string, number>();
	let cursor = 0;
	await Promise.all(
		Array.from({ length: Math.min(STAT_CONCURRENCY, targets.length) }, async () => {
			while (!cancelled()) {
				const index = cursor;
				cursor += 1;
				if (index >= targets.length) return;
				const target = targets[index];
				const stat = await fs.stat(target.path).catch(() => null);
				if (stat) mtimes.set(target.rel, stat.modifiedAt);
			}
		}),
	);
	return cancelled() || mtimes.size === 0 ? null : mtimes;
}

/**
 * 一次扫描的结果怎么用：读到了就换上；没读到（null）就留着上一份，交回 null 表示不动。
 * 一份都还没有时不能空着：调度器等到指纹才开工，没缓存的帧会一直出不了图，所以按空清单
 * 算一份，之后扫到了再换成真的（代价是那时重截一遍）。
 */
export function adoptScan(
	previous: ReadonlyMap<string, number> | null,
	scanned: ReadonlyMap<string, number> | null,
): ReadonlyMap<string, number> | null {
	return scanned ?? (previous === null ? new Map() : null);
}
