/**
 * 文件树里的图片缩略图。
 *
 * 树上一律显示文件类型图标时，一堆截图、插画、设计稿长得一模一样，只能靠文件名猜。
 * 这里为常见图片生成小预览：读一次 base64，缓存成 data URL，行高不变（图标位置放
 * 一张 14×14 的圆角图）。
 *
 * 只处理体积可控的常见位图：SVG 交给文件预览、大图与动图不读——把几 MB 的 base64
 * 塞进每一行会把树滚动拖慢，也容易把内存顶起来。
 */

const THUMBNAIL_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "gif", "avif", "bmp"]);

/** 超过这个体积不做缩略图：读盘与解码的代价超过「扫一眼」的收益。 */
const MAX_THUMBNAIL_BYTES = 2 * 1024 * 1024;

const MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	webp: "image/webp",
	gif: "image/gif",
	avif: "image/avif",
	bmp: "image/bmp",
};

function extensionOf(path: string): string {
	const name = path.slice(path.lastIndexOf("/") + 1).slice(path.lastIndexOf("\\") + 1);
	const dot = name.lastIndexOf(".");
	return dot <= 0 ? "" : name.slice(dot + 1).toLowerCase();
}

export function isThumbnailableImage(path: string): boolean {
	return THUMBNAIL_EXTENSIONS.has(extensionOf(path));
}

/** path → data URL。同一路径只读一次；失败也记下来，避免每次滚动重试。 */
const cache = new Map<string, string | null>();

export function clearThumbnailCache(): void {
	cache.clear();
}

/**
 * 取一张图片的 data URL；不能或不值得显示时返回 null。
 *
 * 调用方在渲染路径上用它，所以命中缓存时是同步返回；未命中先给 null 并在后台补齐，
 * 下次渲染就有图了——树的行高不依赖缩略图，晚一帧出现不会引起跳动。
 */
export function thumbnailFor(path: string, size: number, onReady: () => void): string | null {
	if (!isThumbnailableImage(path)) return null;
	if (size > MAX_THUMBNAIL_BYTES) return null;

	const cached = cache.get(path);
	if (cached !== undefined) return cached;

	// 占位，防止同一帧里多次触发读盘。
	cache.set(path, null);
	const mime = MIME_BY_EXTENSION[extensionOf(path)] ?? "image/png";
	void window.astravia.fs
		.readFile(path)
		.then((file) => {
			if (file.encoding !== "base64" || !file.content) return null;
			return `data:${mime};base64,${file.content}`;
		})
		.catch(() => null)
		.then((url) => {
			cache.set(path, url);
			if (url) onReady();
		});
	return null;
}
