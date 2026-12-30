import { atom } from "jotai";

/** 等待用户授权安装的本地插件包路径，一次展示一个；双击打开、拖入窗口和「导入插件包」都进这里。 */
export const pluginPackageInstallQueueAtom = atom<readonly string[]>([]);

export const requestPluginPackageInstallAtom = atom(null, (_get, set, paths: readonly string[]) => {
	set(pluginPackageInstallQueueAtom, (queue) => [...new Set([...queue, ...paths.filter(Boolean)])]);
});

export const finishPluginPackageInstallAtom = atom(null, (_get, set, path: string) => {
	set(pluginPackageInstallQueueAtom, (queue) => queue.filter((queued) => queued !== path));
});
