import type { PluginFsApi } from "@astravia-org/plugin-sdk";

/** 单张截图封面的体积上限：再大就不往卡面里塞，避免画廊加载被几 MB 的 data URL 拖慢。 */
const MAX_SNAPSHOT_COVER_BYTES = 8 * 1024 * 1024;

/**
 * 用设计自带的 `.snapshots/` 截图当封面。
 *
 * 封面首选位图缓存合成的全景图；位图缓存没有原料时（设计由 agent 直接生成、没在本机
 * 开过画布，或缓存被清过），`.snapshots/` 里往往还留着最近一次截图，那是设计稿的真实
 * 画面，比占位渐变更能代表这份设计。
 */
export async function snapshotCoverDataUrl(fs: PluginFsApi, astraviaDesignPath: string): Promise<string | null> {
	try {
		const entries = await fs.readDir(`${astraviaDesignPath}/.snapshots`);
		const shots = entries
			.filter((entry) => !entry.isDirectory && entry.name.toLowerCase().endsWith(".png"))
			.sort((left, right) => (right.modifiedAt ?? 0) - (left.modifiedAt ?? 0));
		const newest = shots[0];
		if (!newest) return null;
		const binary = await fs.readBinaryFile(newest.path);
		if (binary.size > MAX_SNAPSHOT_COVER_BYTES) return null;
		const mimeType = binary.mimeType || "image/png";
		return `data:${mimeType};base64,${binary.data}`;
	} catch {
		return null;
	}
}
