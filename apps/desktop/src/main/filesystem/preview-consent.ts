import { realpath, stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { isSshProjectUri } from "@astravia/ssh-transport";
import { allowPreviewRoot, isLocalPathReadableForPreview } from "./filesystem-service.js";

export interface PreviewConsentScope {
	readonly kind: "folder" | "file";
	readonly path: string;
}

/** 远程项目有自己的授权根，不走本机的同意流程。 */
export function needsPreviewConsent(filePath: string): boolean {
	return !isSshProjectUri(filePath) && !isLocalPathReadableForPreview(filePath);
}

/**
 * 放行文件所在的文件夹，HTML、Markdown 引用的同目录资源才能一起显示。
 * 文件直接位于磁盘根目录时只放行它自己，否则一次同意会放开整个磁盘。
 */
export function consentScopeFor(filePath: string): PreviewConsentScope {
	const folder = dirname(filePath);
	return dirname(folder) === folder ? { kind: "file", path: filePath } : { kind: "folder", path: folder };
}

/** 征得用户同意后放行只读预览，仅在本次运行内有效。 */
export async function requestPreviewConsent(
	filePath: string,
	confirm: (scope: PreviewConsentScope) => Promise<boolean>,
): Promise<boolean> {
	if (!needsPreviewConsent(filePath)) return true;
	// 同意的是实际会被读取的文件所在的文件夹：符号链接按其真实目标授权，避免链接指向目录之外。
	const resolved = await realpath(resolve(filePath));
	if (!(await stat(resolved)).isFile()) throw new Error("Path is not a file");
	const scope = consentScopeFor(resolved);
	if (!(await confirm(scope))) return false;
	allowPreviewRoot(scope.path);
	return true;
}
