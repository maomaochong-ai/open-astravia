import { archivedSessionPathsAtom } from "@shared/store/atoms";
import { useSetAtom } from "jotai";
import { useEffect } from "react";
import { sessionArchivesFromSnapshot } from "../../../shared/session-archives";

/**
 * 把主进程持有的会话归档同步到渲染进程：首屏拉一次快照，之后跟随广播刷新。
 * 挂在始终挂载的根布局上，侧边栏收起期间也不丢广播。
 */
export function useSessionArchivesSync(): void {
	const setArchives = useSetAtom(archivedSessionPathsAtom);

	useEffect(() => {
		const api = window.astravia?.sessionArchives;
		if (!api) return;
		let disposed = false;
		const apply = (snapshot: Parameters<typeof sessionArchivesFromSnapshot>[0]): void => {
			if (!disposed) setArchives(sessionArchivesFromSnapshot(snapshot));
		};
		void api
			.list()
			.then(apply)
			.catch(() => {
				// 读不到就维持空归档：侧边栏照常显示，不阻塞。
			});
		const unsubscribe = api.onChanged(apply);
		return () => {
			disposed = true;
			unsubscribe();
		};
	}, [setArchives]);
}
