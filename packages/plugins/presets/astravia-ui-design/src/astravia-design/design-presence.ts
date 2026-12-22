import type { PluginFsApi } from "@astravia-org/plugin-sdk";
import { pickDesignPaths } from "./discover";

/**
 * 「当前工作区里到底有没有设计稿」的单一事实源。
 *
 * 存在的理由是工具闸门（{@link ../astravia-design/tool-gate}）要在**每一次模型调用前**回答这个
 * 问题，而唯一的判定手段是递归列举整个 cwd——放在那条热路径上跑，代码仓库越大越贵。
 * 所以这里把结果按 cwd 记住，并让已经在做全量列举的调用方（会话切换时的 Tab 判定）
 * 顺手把结论喂进来：正常情况下闸门一次磁盘都不碰。
 */
const presenceByCwd = new Map<string, boolean>();
/** 在途扫描去重：多个并发 SystemPromptProvider 或会话切换同时查同一个 cwd 时只扫一次。 */
const inFlightByCwd = new Map<string, Promise<string[]>>();

/** 已经拿到文件列表的调用方把结论喂进来（会话切换、astravia_design_create 落盘后）。 */
export function setDesignPresence(cwd: string, present: boolean): void {
	presenceByCwd.set(cwd, present);
}

/** 缓存里已有的结论；没探测过就是 undefined。 */
export function cachedDesignPresence(cwd: string): boolean | undefined {
	return presenceByCwd.get(cwd);
}

/** 测试用：清掉进程内缓存。 */
export function resetDesignPresence(): void {
	presenceByCwd.clear();
	inFlightByCwd.clear();
}

/**
 * 扫一次工作区里的设计路径，并同时刷新存在性与列表缓存。
 * 同一个 cwd 上并发调用合并为一次 `listFilesRecursive(cwd)`。不按 design.json 过滤：
 * v1 单文件设计（`x.astd`）也要算「有设计」，而宿主的 `names` 只能精确匹配文件名。
 */
export function refreshDesignPaths(fs: PluginFsApi, cwd: string): Promise<string[]> {
	const existing = inFlightByCwd.get(cwd);
	if (existing) return existing;
	const pending = fs
		.listFilesRecursive(cwd)
		.catch(() => [])
		.then((files) => {
			const { bundles, legacyFiles } = pickDesignPaths(files);
			const found = [...bundles, ...legacyFiles].sort();
			setDesignPaths(cwd, found);
			return found;
		})
		.finally(() => {
			if (inFlightByCwd.get(cwd) === pending) inFlightByCwd.delete(cwd);
		});
	inFlightByCwd.set(cwd, pending);
	return pending;
}

/** 远程 SSH 工作区的全量递归扫描远超 Hook/Provider 的 3 秒预算，不能在同步热路径里阻塞等待。 */
export function isRemoteWorkspaceCwd(cwd: string): boolean {
	return cwd.startsWith("ssh://");
}

/**
 * cwd 里有没有设计稿。第一次探测会列举一次工作区，之后走缓存。
 *
 * 远程 `ssh://` 工作区在缓存未就绪时不阻塞等待全量扫描，而是触发后台预热并先按「没有」
 * 处理，避免每次模型调用前连续撞上 3 秒 provider 超时；扫描完成后缓存生效。
 *
 * 列举失败按「没有」处理：闸门在拿不准时该关，误开的代价是模型又在纯代码仓库里
 * 看见一排设计工具。
 */
export async function hasDesignInWorkspace(fs: PluginFsApi, cwd: string): Promise<boolean> {
	const cached = presenceByCwd.get(cwd);
	if (cached !== undefined) return cached;
	if (isRemoteWorkspaceCwd(cwd)) {
		void refreshDesignPaths(fs, cwd);
		return false;
	}
	const found = await refreshDesignPaths(fs, cwd);
	return found.length > 0;
}

/**
 * 同一份扫描的另一个结论：这个 cwd 里有哪些设计包。
 *
 * 顶栏入口要的是「点开哪一份」，而拿这份列表必须递归列举整个工作区——不能放在
 * `useAction` 的渲染期。所以和存在性一起，由已经在做全量列举的调用方填进来。
 */
const designsByCwd = new Map<string, string[]>();
const designListeners = new Set<() => void>();

function publishDesigns(cwd: string, next: string[]): void {
	const previous = designsByCwd.get(cwd);
	if (previous && previous.length === next.length && previous.every((path, index) => path === next[index])) return;
	designsByCwd.set(cwd, next);
	for (const listener of designListeners) listener();
}

/** 会话切换时那次全量列举的结论，顺带更新存在性。 */
export function setDesignPaths(cwd: string, paths: readonly string[]): void {
	const sorted = [...paths].sort();
	setDesignPresence(cwd, sorted.length > 0);
	publishDesigns(cwd, sorted);
}

/** 新建 / 迁移出设计后补一条，不必等下一次会话切换才看见。 */
export function addDesignPath(cwd: string, path: string): void {
	const current = designsByCwd.get(cwd) ?? [];
	if (current.includes(path)) return;
	setDesignPresence(cwd, true);
	publishDesigns(cwd, [...current, path].sort());
}

/** 已知的设计包路径；没探测过是 undefined（与「确定了但没有」区分开）。 */
export function cachedDesignPaths(cwd: string): string[] | undefined {
	return designsByCwd.get(cwd);
}

export function subscribeDesignPaths(listener: () => void): () => void {
	designListeners.add(listener);
	return () => designListeners.delete(listener);
}

/** 测试用：清掉进程内的设计列表缓存。 */
export function resetDesignPaths(): void {
	designsByCwd.clear();
	inFlightByCwd.clear();
}
