import type { PluginContext } from "@astravia-org/plugin-sdk";
import { strFromU8, unzipSync } from "fflate";
import { HISTORY_ENTRY, unpackHistoryFromShare } from "../history/history-transfer";
import { bytesToBase64 } from "../shared/binary";
import { manifestPathOf } from "../astravia-design/manifest-types";
import { sanitizeDesignName } from "../astravia-design/scaffold";
import { repairPackagedSnapshot } from "./snapshot-repair";

const WRITE_CONCURRENCY = 12;

export interface PackagedAstraviaDesign {
	manifestJson: string;
	snapshotHtml: string | null;
	/** design-relative path → bytes */
	designFiles: Map<string, Uint8Array>;
	/** 打包好的版本历史。0.6.0 之前导出的包没有这一项。 */
	historyZip: Uint8Array | null;
}

export function parsePackagedAstraviaDesign(bytes: Uint8Array): PackagedAstraviaDesign {
	const entries = unzipSync(bytes);
	const manifest = entries["manifest.json"];
	if (!manifest) throw new Error("share file missing manifest.json");
	const designFiles = new Map<string, Uint8Array>();
	for (const [name, content] of Object.entries(entries)) {
		if (name.startsWith("design/") && !name.endsWith("/")) {
			designFiles.set(name.slice("design/".length), content);
		}
	}
	return {
		manifestJson: strFromU8(manifest),
		// 0.3.1 之前导出的快照可能被 `$&` 展开写坏，读回来时先还原（见 snapshot-repair）。
		snapshotHtml: entries["snapshot.html"] ? repairPackagedSnapshot(strFromU8(entries["snapshot.html"])) : null,
		designFiles,
		historyZip: entries[HISTORY_ENTRY] ?? null,
	};
}

/**
 * Unpack a share file into a working design bundle (`x.astd/`) inside
 * `targetDir`. Returns the new bundle path.
 */
export async function importPackagedAstraviaDesign(
	ctx: PluginContext,
	packaged: PackagedAstraviaDesign,
	targetDir: string,
	sourceFileName: string,
): Promise<string> {
	const baseName = sanitizeDesignName(
		sourceFileName
			.replace(/\.(?:astravia-design-share|astravia-designz|astravia-design)$/i, "")
			.replace(/-share$/i, ""),
	);
	let astraviaDesignPath = `${targetDir}/${baseName}.astd`;
	let suffix = 1;
	while ((await ctx.fs.stat(astraviaDesignPath)) !== null) {
		astraviaDesignPath = `${targetDir}/${baseName}-${suffix}.astd`;
		suffix += 1;
	}
	const entries = [...packaged.designFiles.entries()];
	let cursor = 0;
	const workers = Math.min(WRITE_CONCURRENCY, entries.length);
	await Promise.all(
		Array.from({ length: workers }, async () => {
			while (cursor < entries.length) {
				const index = cursor;
				cursor += 1;
				const [rel, bytes] = entries[index]!;
				await ctx.fs.writeFile(`${astraviaDesignPath}/${rel}`, bytesToBase64(bytes), "base64");
			}
		}),
	);
	await ctx.fs.writeFile(manifestPathOf(astraviaDesignPath), packaged.manifestJson);
	// 历史在源码之后还原：`.history/` 里存的就是这些文件的旧版本，先落地内容再接上历史，
	// 之后第一次打开这份设计时不会因为「工作区与 HEAD 不一致」而多出一个空版本。
	if (packaged.historyZip) {
		await unpackHistoryFromShare(ctx, astraviaDesignPath, bytesToBase64(packaged.historyZip));
	}
	return astraviaDesignPath;
}
