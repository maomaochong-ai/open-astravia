import type { PluginContext } from "@astravia-org/plugin-sdk";
import { strToU8, type Zippable, zip, zipSync } from "fflate";
import { buildDesign } from "../engine/engine-manager";
import { HISTORY_ENTRY, packHistoryForShare } from "../history/history-transfer";
import { base64ToBytes, bytesToBase64 } from "../shared/binary";
import type { DesignSession } from "../astravia-design/design-session";
import { MANIFEST_FILE } from "../astravia-design/manifest-types";
import { SHARE_EXTENSION } from "./share-format";

const BUILD_DIR = ".astravia-design-build";
// `.notes.json` 是用户和 Astravia 之间的工作批注，不是设计内容，分享包不带。
// `design.json` 在包里单独以 manifest.json 落一份，不重复进 design/。
// `.history-pack.zip` 是并行打包历史时可能存在的临时中转文件。
const EXCLUDED_PREFIXES = [
	`${BUILD_DIR}/`,
	"node_modules/",
	".snapshots/",
	".notes.json",
	".history-pack.zip",
	MANIFEST_FILE,
];

const TEXT_EXTENSIONS = new Set(["tsx", "ts", "css", "json", "html", "svg", "md", "txt", "js", "mjs"]);
/** 自身已经压缩过的格式：zip 直接 STORE（level 0），避免徒劳 deflate。 */
const ALREADY_COMPRESSED_EXTENSIONS = new Set([
	"png",
	"jpg",
	"jpeg",
	"webp",
	"gif",
	"avif",
	"woff2",
	"mp4",
	"webm",
	"zip",
	"gz",
	"br",
]);

const FILE_IO_CONCURRENCY = 12;

const ASYNC_ZIP_COMPRESSIBLE_THRESHOLD = 2 * 1024 * 1024;

function zipSmart(entries: Zippable, compressibleBytes: number): Promise<Uint8Array> {
	// 小于 2MB 可压缩内容走同步 zipSync：避免 fflate.zip 为单文件起 worker_threads 的 ~25ms 固定开销。
	// 已经压缩过的 PNG/WebP/history.zip 都是 level 0 STORE，几乎零 CPU 耗时。
	if (compressibleBytes < ASYNC_ZIP_COMPRESSIBLE_THRESHOLD) {
		return Promise.resolve(zipSync(entries));
	}
	return new Promise((resolve, reject) => {
		zip(entries, (error, data) => {
			if (error) reject(error);
			else resolve(data);
		});
	});
}

async function runBounded<T>(items: readonly T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
	if (items.length === 0) return;
	let cursor = 0;
	const workers = Math.min(limit, items.length);
	await Promise.all(
		Array.from({ length: workers }, async () => {
			while (cursor < items.length) {
				const index = cursor;
				cursor += 1;
				await worker(items[index]!);
			}
		}),
	);
}

/**
 * 把 `needle` 换成 `replacement` 的**字面量**版本。
 *
 * `String.replace(string, string)` 会解释替换串里的 `$&`、`$'`、`` $` ``、`$1`：压缩后的
 * react / react-router 里就有 `.replace(Rt,"$&/")` 这类代码，`$&` 会被展开成刚匹配掉的
 * 那段 `<script … src="…"></script>`，于是 script 提前闭合，快照里剩下的 JS 全部变成
 * 页面正文——分享包预览显示成一堆乱码就是这么来的。replacer 函数没有这层解释。
 */
function replaceOnce(source: string, needle: string, replacement: string): string {
	return source.replace(needle, () => replacement);
}

/**
 * Inline the vite build output (single chunk, see engine config) into one
 * self-contained snapshot.html so packaged previews render offline without a
 * server. Relative asset references (design assets/) are a documented v1
 * limitation of packaged previews.
 */
export async function buildSnapshotHtml(ctx: PluginContext, outDir: string): Promise<string> {
	let html = (await ctx.fs.readFile(`${outDir}/index.html`)).content;
	const scriptMatch = html.match(/<script[^>]*type="module"[^>]*src="([^"]+)"[^>]*><\/script>/);
	const linkPattern = /<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g;
	const links = [...html.matchAll(linkPattern)];

	const [jsContent, cssContents] = await Promise.all([
		scriptMatch
			? ctx.fs.readFile(`${outDir}/${scriptMatch[1].replace(/^\//, "")}`).then((file) => file.content)
			: Promise.resolve(null),
		Promise.all(
			links.map((link) => ctx.fs.readFile(`${outDir}/${link[1].replace(/^\//, "")}`).then((file) => file.content)),
		),
	]);

	if (scriptMatch && jsContent !== null) {
		const js = jsContent.replaceAll("</script>", "<\\/script>");
		html = replaceOnce(html, scriptMatch[0], `<script type="module">${js}</script>`);
	}
	for (let i = 0; i < links.length; i += 1) {
		html = replaceOnce(html, links[i]![0], `<style>${cssContents[i]!}</style>`);
	}
	return html;
}

export interface DesignPackage {
	/** 建议文件名，作为另存为对话框的默认值。 */
	fileName: string;
	/** zip 字节的 base64 文本。 */
	base64: string;
}

/**
 * Pack the design bundle into a self-contained share file (zip):
 * manifest.json + design sources + snapshot.html. Returns the bytes; the
 * caller decides where they land.
 */
export async function buildDesignPackage(ctx: PluginContext, session: DesignSession): Promise<DesignPackage> {
	const outDir = `${session.dirPath}/${BUILD_DIR}`;
	let compressibleBytes = 0;
	const manifestBytes = strToU8(`${JSON.stringify(session.manifest, null, "\t")}\n`);
	compressibleBytes += manifestBytes.byteLength;
	const zipEntries: Zippable = {
		"manifest.json": [manifestBytes, { level: 1 }],
	};

	// 并行推进三条独立链路：1) 构建并内联快照；2) 并发读取设计文件；3) 打包版本历史。
	const snapshotPromise = buildDesign(ctx, session.dirPath, outDir).then(() => buildSnapshotHtml(ctx, outDir));
	const historyPromise = packHistoryForShare(ctx, session.dirPath);
	const filesPromise = ctx.fs.listFilesRecursive(session.dirPath).then(async (files) => {
		const included = files
			.map((file) => ({ file, rel: file.relPath.replaceAll("\\", "/") }))
			.filter(({ rel }) => !EXCLUDED_PREFIXES.some((prefix) => rel.startsWith(prefix)));
		await runBounded(included, FILE_IO_CONCURRENCY, async ({ file, rel }) => {
			const extension = rel.split(".").pop()?.toLowerCase() ?? "";
			if (TEXT_EXTENSIONS.has(extension)) {
				const text = await ctx.fs.readFile(file.path);
				const bytes = strToU8(text.content);
				compressibleBytes += bytes.byteLength;
				zipEntries[`design/${rel}`] = [bytes, { level: 1 }];
			} else {
				const binary = await ctx.fs.readBinaryFile(file.path);
				const bytes = base64ToBytes(binary.data);
				const level = ALREADY_COMPRESSED_EXTENSIONS.has(extension) ? 0 : 1;
				if (level > 0) compressibleBytes += bytes.byteLength;
				zipEntries[`design/${rel}`] = [bytes, { level }];
			}
		});
	});

	const [snapshotHtml, history] = await Promise.all([snapshotPromise, historyPromise, filesPromise]);
	const snapshotBytes = strToU8(snapshotHtml);
	compressibleBytes += snapshotBytes.byteLength;
	zipEntries["snapshot.html"] = [snapshotBytes, { level: 1 }];

	// 版本历史跟着分享包走（ADR-0069）：收包方导入后能看到这份设计是怎么长成这样的。
	// history.zip 本身已经是 zip，STORE（level 0）直接归档。
	if (history.kind === "ok") zipEntries[HISTORY_ENTRY] = [base64ToBytes(history.base64), { level: 0 }];
	if (history.kind === "too-large") {
		ctx.ui.notify({
			variant: "warning",
			message: ctx.i18n.t("gallery.export.historyTooLarge", { size: Math.round(history.bytes / 1024 / 1024) }),
		});
	}

	const zipped = await zipSmart(zipEntries, compressibleBytes);
	await ctx.fs.delete(outDir).catch(() => {});
	return {
		fileName: `${session.name}-share.${SHARE_EXTENSION}`,
		base64: bytesToBase64(zipped),
	};
}

/**
 * 构建分享包并让用户在系统另存为对话框里挑落点。
 *
 * 不写进项目目录：导出的产物是给人拿去分享的，不属于设计源码，落回工作区只会污染
 * 文件树并被下一次导入/构建误当成内容。用户取消时返回 `null`。
 */
export async function exportDesign(ctx: PluginContext, session: DesignSession): Promise<string | null> {
	const pkg = await buildDesignPackage(ctx, session);
	return await ctx.fs.saveAs(pkg.fileName, pkg.base64, "base64", {
		filters: [{ name: "Astravia Design", extensions: [SHARE_EXTENSION] }],
	});
}
