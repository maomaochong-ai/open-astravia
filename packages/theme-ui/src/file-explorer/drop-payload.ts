/**
 * 文件树拖放落点的判定。
 *
 * Windows 上文件树用 Electron 原生 startDrag（CF_HDROP）起拖，拖回同一窗口时
 * Chromium 不一定把类型报成 "Files"，可能只剩 text/plain、text/uri-list，甚至空
 * types。早期只认 "Files" 时 `dragover` 判定失败就不 `preventDefault`，浏览器把
 * 这次拖放判成「不允许放置」：光标显示禁止符号，松手后文件弹回原目录，看起来
 * 就是「拖到其他目录失败」。这里与输入框 `drop-payload.ts` 用同一套判定。
 */

export const FILE_TREE_DRAG_MIME = "application/astravia-path";

export type FileTreeDropKind = "internal" | "files";

export interface FileTreeDragLike {
	readonly type: string;
	readonly dataTransfer: DataTransfer | null;
}

/** dragover / drop 阶段能否接受这次拖放；null 表示不是文件拖放，应当放行给上层。 */
export function detectFileTreeDropKind(event: FileTreeDragLike): FileTreeDropKind | null {
	const transfer = event.dataTransfer;
	// 没有 dataTransfer 说明根本不是拖放事件（drop 阶段它一定存在），不要抢走别的事件。
	if (!transfer) return null;
	const types = Array.from(transfer.types);
	if (types.includes(FILE_TREE_DRAG_MIME)) return "internal";
	if (types.includes("Files")) return "files";
	// Windows 的 CF_HDROP 拖回同一窗口时常常只剩 text/plain；这时读不到内容，只能
	// 乐观接受，drop 阶段解析不出路径就自然什么都不做。
	if (types.includes("text/uri-list") || types.includes("text/plain")) return "files";
	// drop 阶段才读得到文件列表；URI 列表同样是文件拖放，Windows 上常常只有它。
	if (event.type === "drop" && ((transfer.files.length ?? 0) > 0 || types.includes("text/uri-list"))) {
		return "files";
	}
	// 空 types 只可能来自原生拖拽，按文件放行。
	if (types.length === 0) return "files";
	return null;
}

/** 应用内部拖拽载荷：JSON 数组，或早期版本的单个路径。 */
export function parseInternalDragPaths(raw: string): string[] {
	if (!raw) return [];
	try {
		const parsed: unknown = JSON.parse(raw);
		if (Array.isArray(parsed)) {
			return parsed.filter((item): item is string => typeof item === "string" && item.length > 0);
		}
	} catch {
		// legacy single-path payload
	}
	return [raw];
}

/** 原生拖拽偶尔只给 URI 列表；从 file:// 还原绝对路径。 */
export function parseFileUriList(raw: string): string[] {
	if (!raw) return [];
	const paths: string[] = [];
	for (const line of raw.split(/\r?\n/)) {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith("#") || !trimmed.startsWith("file:")) continue;
		try {
			const decoded = decodeURIComponent(new URL(trimmed).pathname);
			// Windows 的 file URL 是 file:///C:/dir/a.txt，pathname 多一个前导斜杠。
			paths.push(/^\/[A-Za-z]:[\\/]/.test(decoded) ? decoded.slice(1) : decoded);
		} catch {
			// 非法 URI 直接跳过
		}
	}
	return paths;
}

/**
 * drop 阶段解析出这次拖动的本机路径。
 *
 * 优先用应用内 MIME（结构化多选），其次 uri-list / text-plain 里的 file:// URL。
 * 解析不到就交给调用方回退到 `dataTransfer.files`。
 */
export function readDroppedFilePaths(transfer: DataTransfer | null): string[] {
	if (!transfer) return [];
	const internal = parseInternalDragPaths(transfer.getData(FILE_TREE_DRAG_MIME));
	if (internal.length > 0) return internal;
	const uriList = parseFileUriList(transfer.getData("text/uri-list"));
	if (uriList.length > 0) return uriList;
	// 单文件拖拽时 text/plain 就是那条 file URL。
	return parseFileUriList(transfer.getData("text/plain"));
}
