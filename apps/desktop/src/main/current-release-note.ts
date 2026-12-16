import { existsSync, readFileSync } from "node:fs";
import { dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { stripReleaseNoteHeader } from "../shared/release-note-header.js";
import { type ReleaseNoteLanguage, selectReleaseNoteLanguage } from "../shared/release-note-language.js";

export { stripReleaseNoteHeader };

const IMAGE_MIME: Record<string, string> = {
	".webp": "image/webp",
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".gif": "image/gif",
	".avif": "image/avif",
};

const MARKDOWN_IMAGE = /(!\[[^\]]*\]\()([^)\s]+)(\))/g;

function resolveReleaseImage(destination: string, releaseNotesDir: string): { filePath: string; mime: string } | null {
	let decoded: string;
	try {
		decoded = decodeURIComponent(destination);
	} catch {
		return null;
	}
	if (/^[a-z][a-z0-9+.-]*:/i.test(decoded) || decoded.startsWith("/") || decoded.startsWith("\\")) return null;
	const normalized = decoded.replace(/\\/g, "/").replace(/^\.\//, "");
	if (!normalized.startsWith("assets/")) return null;
	const segments = normalized.split("/");
	if (segments.some((segment) => !segment || segment === "." || segment === ".." || segment.includes(":")))
		return null;
	const mime = IMAGE_MIME[extname(normalized).toLowerCase()];
	if (!mime) return null;
	const assetsRoot = resolve(releaseNotesDir, "assets");
	const filePath = resolve(assetsRoot, ...segments.slice(1));
	const rel = relative(assetsRoot, filePath);
	if (!rel || rel.startsWith("..") || isAbsolute(rel)) return null;
	return { filePath, mime };
}

/**
 * 把说明里指向同目录 `assets/` 的本地配图内嵌成 data URL。
 *
 * 预览里的 Markdown 是内存中的 Blob，没有可读取的相对目录；打包后的说明也不能依赖
 * 网络拉 GitHub 上的旧图。开发态与打包态资源都放在说明文件旁的 `assets/`，缺失、
 * 越界或格式不支持时保留原始 Markdown，不阻断整篇说明。
 */
function inlineReleaseNoteImages(markdown: string, releaseNotesDir: string): string {
	const parts = markdown.split(/(\r\n|\n|\r)/);
	let fence: { character: string; length: number } | null = null;
	return parts
		.map((line, index) => {
			if (index % 2 === 1) return line;
			const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
			if (marker) {
				const character = marker[0] ?? "";
				if (!fence) {
					fence = { character, length: marker.length };
				} else if (
					character === fence.character &&
					marker.length >= fence.length &&
					line.slice(line.indexOf(marker) + marker.length).trim() === ""
				) {
					fence = null;
				}
				return line;
			}
			if (fence) return line;
			return line.replace(MARKDOWN_IMAGE, (match, prefix: string, destination: string, suffix: string) => {
				const image = resolveReleaseImage(destination, releaseNotesDir);
				if (!image || !existsSync(image.filePath)) return match;
				try {
					return `${prefix}data:${image.mime};base64,${readFileSync(image.filePath).toString("base64")}${suffix}`;
				} catch {
					return match;
				}
			});
		})
		.join("");
}

export interface CurrentReleaseNoteOptions {
	readonly version: string;
	readonly isPackaged: boolean;
	readonly resourcesPath: string;
	readonly cwd: string;
}

/**
 * 随包发布说明的路径。
 *
 * 打包后由 prepare-pack 放进 `Resources/release-notes/v<版本>.md`；开发态直接读仓库里的
 * `.github/release-notes`（cwd 为 apps/desktop）。单独暴露是为了在缺失时能打出**具体路径**
 * ——「暂无这个版本的介绍」本身不告诉任何人文件该放哪。
 */
export function currentReleaseNotePath(options: CurrentReleaseNoteOptions): string {
	const fileName = `v${options.version}.md`;
	return options.isPackaged
		? join(options.resourcesPath, "release-notes", fileName)
		: join(options.cwd, "..", "..", ".github", "release-notes", fileName);
}

/**
 * 当前版本的发布说明（Markdown，已去掉标题，只留界面语言对应的一段）。
 *
 * 文件名与 `app.getVersion()` 必须逐字一致：版本升了却没建对应文件时，界面上只会显示
 * 「暂无这个版本的介绍」。这种失败在用户侧看不出来，所以由调用方把路径打进日志。
 */
export function readCurrentReleaseNote(
	options: CurrentReleaseNoteOptions & { readonly language: ReleaseNoteLanguage },
): string | undefined {
	const filePath = currentReleaseNotePath(options);
	if (!existsSync(filePath)) return undefined;
	try {
		const selected = selectReleaseNoteLanguage(readFileSync(filePath, "utf-8"), options.language);
		const markdown = stripReleaseNoteHeader(selected);
		if (!markdown) return undefined;
		return inlineReleaseNoteImages(markdown, dirname(filePath));
	} catch {
		return undefined;
	}
}
