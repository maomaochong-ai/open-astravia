import { realpathSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";

function normalizePath(path: string, caseInsensitive: boolean): string {
	const normalized = path.replace(/\\/g, "/");
	const prefixed = normalized.startsWith("//") ? normalized : normalized.replace(/\/+/g, "/");
	const drive = /^[A-Za-z]:\//.exec(prefixed)?.[0];
	const absolute = prefixed.startsWith("/") || prefixed.startsWith("//") || drive !== undefined;
	const root = drive ?? (prefixed.startsWith("//") ? "//" : "/");
	const rest = absolute ? prefixed.slice(drive ? drive.length : root.length) : prefixed;
	const segments: string[] = [];
	for (const part of rest.split("/")) {
		if (!part || part === ".") continue;
		if (part === "..") {
			segments.pop();
			continue;
		}
		segments.push(part);
	}
	const joined = `${root}${segments.join("/")}`;
	return caseInsensitive ? joined.toLowerCase() : joined;
}

/**
 * 相对路径按 `cwd` 解析、绝对路径原样解析后，判断目标是否仍落在 `cwd` 内。
 * 用于通用工蜂只能改自己工作副本/共享目录内的文件；防止绝对路径或 `..` 越界写回项目目录。
 */
export function isPathInsideCwd(cwd: string, target: string): boolean {
	const caseInsensitive = /^[A-Za-z]:[\\/]/.test(cwd) || /^[A-Za-z]:[\\/]/.test(target);
	const normalizedCwd = normalizePath(cwd, caseInsensitive);
	const absoluteTarget = target.replace(/\\/g, "/");
	const isAbsolute = absoluteTarget.startsWith("/") || /^[A-Za-z]:\//.test(absoluteTarget);
	const resolvedTarget = normalizePath(isAbsolute ? target : `${cwd}/${target}`, caseInsensitive);
	return resolvedTarget === normalizedCwd || resolvedTarget.startsWith(`${normalizedCwd}/`);
}

/** 共享目录模式下工蜂声明的可写路径（相对协调者目录）。 */
export interface SwarmClaimScope {
	readonly cwd: string;
	readonly paths: readonly string[];
}

/**
 * 共享目录工蜂的写入目标是否落在自己的声明路径里。
 * 目标先按 cwd 解析并限制在项目目录内，再与每条声明路径按目录前缀比较。
 */
export function isPathWithinClaims(cwd: string, target: string, paths: readonly string[]): boolean {
	if (!target || paths.length === 0) return false;
	const caseInsensitive = /^[A-Za-z]:[\\/]/.test(cwd) || /^[A-Za-z]:[\\/]/.test(target);
	const norm = (value: string) => normalizePath(value, caseInsensitive).replace(/^\.\//, "").replace(/\/+$/, "");
	if (!isPathInsideCwd(cwd, target)) return false;
	const absoluteTarget = target.replace(/\\/g, "/");
	const isAbsolute = absoluteTarget.startsWith("/") || /^[A-Za-z]:\//.test(absoluteTarget);
	const resolved = norm(isAbsolute ? target : `${cwd}/${target}`);
	const root = norm(cwd);
	const relative = resolved === root ? "" : resolved.slice(root.length + 1);
	if (!relative) return false;
	return paths
		.map((path) => {
			const resolvedClaim = norm(`${cwd}/${path}`);
			return resolvedClaim.startsWith(`${root}/`) ? resolvedClaim.slice(root.length + 1) : "";
		})
		.filter((claim) => claim.length > 0)
		.some((claim) => relative === claim || relative.startsWith(`${claim}/`));
}

/** 核实者可以进入并运行检查命令的工蜂工作副本。 */
export interface VerifiableCopy {
	readonly worker: string;
	readonly cwd: string;
}

const CD = String.raw`[ \t]*cd[ \t]+(?:"([^"]+)"|'([^']+)'|([^\s;&|"'\`$()<>]+))[ \t]*&&`;
/** 模型写出的命令必须以 cd 开头。 */
const LEADING_CD = new RegExp(`^${CD}`);
/** shell 加完前缀后命令可能由前缀行开始，允许在任意行首。 */
const LEADING_CD_AFTER_PREFIX = new RegExp(`^${CD}`, "m");

/**
 * 从命令开头的 `cd <目录> &&` 读出命令所在的工作副本。
 * 用于核实者：只有在一只工蜂的工作副本里，才允许运行测试等可能写入的命令。
 */
export function copyOfCommand(
	command: string,
	cwd: string,
	copies: readonly VerifiableCopy[],
	options: { readonly afterPrefix?: boolean } = {},
): VerifiableCopy | undefined {
	const match = (options.afterPrefix ? LEADING_CD_AFTER_PREFIX : LEADING_CD).exec(command);
	const target = match?.[1] ?? match?.[2] ?? match?.[3];
	if (!target) return undefined;
	const directory = canonical(resolve(cwd, target));
	return copies.find((copy) => contains(canonical(resolve(copy.cwd)), directory));
}

/** 核实者的命令被拒绝时，告诉它可以在哪些工蜂副本里运行检查。 */
export function verifierCommandHint(copies: readonly VerifiableCopy[]): string {
	if (copies.length === 0) return "No worker has a working copy to run tests in yet.";
	return [
		"To run tests or other checks, run them inside the working copy of the worker you check, starting the command with `cd <copy> &&`:",
		...copies.map((copy) => `- @${copy.worker}: ${copy.cwd}`),
	].join("\n");
}

function contains(root: string, path: string): boolean {
	const inner = relative(root, path);
	return inner === "" || (!inner.startsWith("..") && !isAbsolute(inner));
}

/** macOS 通过 /var 与 /private/var 访问临时目录；存在时用真实路径比较。 */
function canonical(path: string): string {
	try {
		return realpathSync.native(path);
	} catch {
		return path;
	}
}
