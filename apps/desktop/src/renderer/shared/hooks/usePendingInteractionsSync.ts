import { pendingInteractionPathsAtom } from "@shared/store/pending-interactions-atoms";
import { useSetAtom } from "jotai";
import { useEffect } from "react";

/**
 * 同步「正在等用户处理的会话」到 `pendingInteractionPathsAtom`。
 *
 * 与 `useRunningSessionsSync` 一样必须挂在始终存活的根级组件上：窗口重载期间事件会丢，
 * 所以订阅前先用主进程快照收敛一次，之后只吃增量。
 *
 * 集合的真相在主进程（与 Dock 徽标同一份，见 `main/ipc/session.ts` 的 `pendingQuestionPaths`）：
 * 提问、计划复核与 MCP 授权询问三类都计入，因此这里拿到的直接是会话路径，不需要再把
 * runtime id 映射成路径——那层映射在渲染层只会跟着会话列表刷新反复重建。
 */
export function usePendingInteractionsSync(): void {
	const setPendingInteractions = useSetAtom(pendingInteractionPathsAtom);
	useEffect(() => {
		let cancelled = false;
		// 快照与增量可能交错：快照回来之前已经收到的变化不能被它覆盖掉。
		let receivedEvent = false;

		void window.astravia.session
			.listPendingQuestionPaths()
			.then((paths) => {
				if (cancelled || receivedEvent) return;
				setPendingInteractions(new Map(paths.map((path) => [path, 1])));
			})
			.catch((error: unknown) => console.warn("[pending-interactions] snapshot failed", error));

		const unsubscribe = window.astravia.session.onPendingQuestionChanged(({ sessionPath, hasPendingQuestion }) => {
			receivedEvent = true;
			setPendingInteractions((previous) => {
				const had = previous.has(sessionPath);
				if (hasPendingQuestion === had) return previous;
				const next = new Map(previous);
				if (hasPendingQuestion) next.set(sessionPath, 1);
				else next.delete(sessionPath);
				return next;
			});
		});

		return () => {
			cancelled = true;
			unsubscribe();
		};
	}, [setPendingInteractions]);
}
