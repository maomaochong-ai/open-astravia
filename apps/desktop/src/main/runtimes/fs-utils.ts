import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/** 仅在目录缺失时创建，避免热启动每次触发不必要的 mkdir 系统调用。 */
export function ensureDirIfMissingSync(dirPath: string): boolean {
	if (existsSync(dirPath)) return false;
	mkdirSync(dirPath, { recursive: true });
	return true;
}

/** 异步版本：仅在目录缺失时创建。 */
export async function ensureDirIfMissing(dirPath: string): Promise<boolean> {
	try {
		await access(dirPath);
		return false;
	} catch {
		await mkdir(dirPath, { recursive: true });
		return true;
	}
}

/**
 * 仅在文件内容变化或文件不存在时写入，避免 Windows 热启动重复改写 `.cmd`/`.py`/配置文件
 * 触发 Defender 同步扫描。返回是否实际执行了写入。
 */
export function writeFileIfChangedSync(filePath: string, content: string): boolean {
	try {
		if (readFileSync(filePath, "utf-8") === content) {
			return false;
		}
	} catch {
		// 文件不存在或不可读时继续写入。
	}
	ensureDirIfMissingSync(dirname(filePath));
	writeFileSync(filePath, content, "utf-8");
	return true;
}

/** 异步版本：仅在文件内容变化或文件不存在时写入。返回是否实际执行了写入。 */
export async function writeFileIfChanged(filePath: string, content: string): Promise<boolean> {
	try {
		if ((await readFile(filePath, "utf-8")) === content) {
			return false;
		}
	} catch {
		// 文件不存在或不可读时继续写入。
	}
	await ensureDirIfMissing(dirname(filePath));
	await writeFile(filePath, content, "utf-8");
	return true;
}
