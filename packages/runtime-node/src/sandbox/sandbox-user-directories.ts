import { realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, resolve as resolvePath } from "node:path";
import { getAstraviaConfigDirName, getAstraviaHomePath } from "@astravia/action-rpc";
import { expandHome, getSandboxDenyRoots, isPathInsideRoot } from "./sandbox-permissions.js";

/** 用户在设置里长期放行的工作区外目录（ADR-0190）。 */
export interface SandboxUserDirectories {
	/** 只读放行。 */
	readonly readable: readonly string[];
	/** 可读可写。 */
	readonly writable: readonly string[];
}

export type SandboxUserDirectoryProblem = "invalid" | "missing" | "not-directory" | "too-broad" | "sensitive";

export type SandboxUserDirectoriesResolver = () => Promise<SandboxUserDirectories> | SandboxUserDirectories;

const NONE: SandboxUserDirectories = { readable: [], writable: [] };

let userDirectoriesResolver: SandboxUserDirectoriesResolver | undefined;

/** 安装（或以 `undefined` 卸下）用户放行目录的来源。每次工具调用实时读取，改设置后立即生效。 */
export function setSandboxUserDirectoriesResolver(resolver: SandboxUserDirectoriesResolver | undefined): void {
	userDirectoriesResolver = resolver;
}

type InspectedDirectory =
	| { readonly directory: string; readonly problem?: undefined }
	| { readonly directory?: undefined; readonly problem: SandboxUserDirectoryProblem };

async function withRealPaths(paths: readonly string[]): Promise<string[]> {
	const real = await Promise.all(paths.map((path) => realpath(path).catch(() => path)));
	return [...new Set([...paths, ...real])];
}

/** 不能放行的位置：敏感目录，以及 Astravia 自己的主目录（里面有本设置、插件与凭据）。 */
function protectedRoots(): Promise<string[]> {
	return withRealPaths([
		...getSandboxDenyRoots(),
		resolvePath(getAstraviaHomePath()),
		join(homedir(), getAstraviaConfigDirName()),
	]);
}

async function inspectDirectory(input: string): Promise<InspectedDirectory> {
	const expanded = expandHome(input.trim());
	if (!isAbsolute(expanded)) return { problem: "invalid" };
	let directory: string;
	try {
		directory = await realpath(expanded);
		if (!(await stat(directory)).isDirectory()) return { problem: "not-directory" };
	} catch {
		return { problem: "missing" };
	}
	const roots = await protectedRoots();
	if (roots.some((root) => isPathInsideRoot(directory, root))) return { problem: "sensitive" };
	// 磁盘根目录、用户主目录及其上级，或包着敏感目录的任何上级目录。
	const homes = await withRealPaths([homedir()]);
	if (
		resolvePath(directory, "..") === directory ||
		[...homes, ...roots].some((path) => isPathInsideRoot(path, directory))
	) {
		return { problem: "too-broad" };
	}
	return { directory };
}

/** 设置页保存前的检查；可以放行时返回 undefined。 */
export async function checkSandboxUserDirectory(path: string): Promise<SandboxUserDirectoryProblem | undefined> {
	return (await inspectDirectory(path)).problem;
}

/**
 * 当前生效的目录，已取 realpath。不合规或已不存在的目录直接略去：检查不能只放在设置页，
 * 目录保存后可能被换成指向别处的链接，配置文件也可能被手工改过。
 */
export async function resolveSandboxUserDirectories(): Promise<SandboxUserDirectories> {
	if (!userDirectoriesResolver) return NONE;
	let configured: SandboxUserDirectories;
	try {
		configured = await userDirectoriesResolver();
	} catch {
		return NONE;
	}
	const [readable, writable] = await Promise.all([usable(configured.readable), usable(configured.writable)]);
	return { readable, writable };
}

async function usable(paths: readonly string[]): Promise<string[]> {
	const inspected = await Promise.all(paths.map(inspectDirectory));
	return [...new Set(inspected.flatMap(({ directory }) => (directory === undefined ? [] : [directory])))];
}
