import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { type HomePathOptions, resolveHomePath } from "../utils/home-path.js";

export type IdentityFileError = "empty" | "invalid" | "not-found" | "not-a-file" | "unreadable";
export type IdentityFileWarning = "permissions-too-open";

export interface IdentityFileInspection {
	/** 没有不可用错误时为 true；权限过宽只是警告，不影响使用。 */
	ok: boolean;
	resolvedPath: string;
	error?: IdentityFileError;
	warning?: IdentityFileWarning;
}

/** OpenSSH 在 POSIX 上会拒绝组或其他用户可访问的私钥。 */
export function hasOverlyOpenPermissions(mode: number): boolean {
	return (mode & 0o077) !== 0;
}

/**
 * 检查用户选择或手填的私钥路径：是否可定位、是否为普通文件、是否可读，以及 POSIX
 * 权限是否过宽。只做 stat/access，不读取文件内容，也不会阻塞调用方的事件循环。
 */
export async function inspectIdentityFile(raw: string, options: HomePathOptions = {}): Promise<IdentityFileInspection> {
	const value = raw.trim();
	if (value.length === 0) return { ok: false, resolvedPath: "", error: "empty" };
	if (value.includes("\0")) return { ok: false, resolvedPath: "", error: "invalid" };

	const platform = options.platform ?? process.platform;
	const resolvedPath = resolveHomePath(value, { ...options, platform });
	if (resolvedPath.length === 0 || resolvedPath.includes("\0")) {
		return { ok: false, resolvedPath: "", error: "invalid" };
	}

	let info: Awaited<ReturnType<typeof stat>>;
	try {
		info = await stat(resolvedPath);
	} catch (error) {
		const code = (error as NodeJS.ErrnoException | undefined)?.code;
		return { ok: false, resolvedPath, error: code === "ENOENT" ? "not-found" : "unreadable" };
	}
	if (!info.isFile()) return { ok: false, resolvedPath, error: "not-a-file" };

	if (platform !== "win32" && (info.mode & 0o444) === 0) {
		return { ok: false, resolvedPath, error: "unreadable" };
	}
	try {
		await access(resolvedPath, constants.R_OK);
	} catch {
		return { ok: false, resolvedPath, error: "unreadable" };
	}

	if (platform !== "win32" && hasOverlyOpenPermissions(info.mode)) {
		return { ok: true, resolvedPath, warning: "permissions-too-open" };
	}
	return { ok: true, resolvedPath };
}
