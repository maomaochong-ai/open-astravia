/** 设置 → 常规 → 沙箱：用户长期放行的工作区外目录（ADR-0190）。 */
export interface SandboxDirectories {
	/** 只读放行。 */
	readonly readable: readonly string[];
	/** 可读可写。 */
	readonly writable: readonly string[];
}

/** 目录不能放行的原因；路径形状之外的几项要看磁盘，由主进程判断。 */
export type SandboxDirectoryProblem = "invalid" | "missing" | "not-directory" | "too-broad" | "sensitive";

export const EMPTY_SANDBOX_DIRECTORIES: SandboxDirectories = { readable: [], writable: [] };

export const MAX_SANDBOX_DIRECTORIES = 32;
const MAX_PATH_LENGTH = 1024;

/** 读取落盘的配置：不是列表、不是文字或重复的项丢掉。目录是否安全在每次使用时再查。 */
export function normalizeSandboxDirectories(value: unknown): SandboxDirectories {
	const fields = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
	return { readable: normalizeList(fields.readable), writable: normalizeList(fields.writable) };
}

function normalizeList(value: unknown): readonly string[] {
	if (!Array.isArray(value)) return [];
	const paths = value
		.filter((item): item is string => typeof item === "string")
		.map((item) => item.trim())
		.filter((path) => path.length > 0 && path.length <= MAX_PATH_LENGTH);
	return [...new Set(paths)].slice(0, MAX_SANDBOX_DIRECTORIES);
}
