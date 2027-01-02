import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import lockfile from "proper-lockfile";

/** File-backed text storage keyed by a caller-owned scope type. */
export class NodeScopedTextStorage<Scope extends string> {
	constructor(private readonly paths: Readonly<Record<Scope, string>>) {}

	read(scope: Scope): string | undefined {
		const path = this.paths[scope];
		return existsSync(path) ? readFileSync(path, "utf-8") : undefined;
	}

	withLock(scope: Scope, operation: (current: string | undefined) => string | undefined): void {
		const path = this.paths[scope];
		const directory = dirname(path);
		let release: (() => void) | undefined;
		try {
			const fileExists = existsSync(path);
			if (fileExists) release = lockfile.lockSync(path, { realpath: false });
			const current = fileExists ? readFileSync(path, "utf-8") : undefined;
			const next = operation(current);
			if (next === undefined) return;
			if (!existsSync(directory)) mkdirSync(directory, { recursive: true });
			if (!release) release = lockfile.lockSync(path, { realpath: false });
			// 无锁 read() 可能在另一个进程写入时读取同一路径；先写同目录临时文件再原子替换，
			// 避免读到截断或半截 JSON。
			const temporaryPath = `${path}.${process.pid}.${randomUUID()}.tmp`;
			try {
				writeFileSync(temporaryPath, next, "utf-8");
				renameSync(temporaryPath, path);
			} catch (error) {
				try {
					unlinkSync(temporaryPath);
				} catch {
					// 临时文件可能尚未创建或已被替换，不覆盖原始写入错误。
				}
				throw error;
			}
		} finally {
			release?.();
		}
	}
}
