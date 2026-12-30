import { swarmWorkingSessionPathsAtom } from "@shared/store/running-sessions-atoms";
import { useSetAtom } from "jotai";
import { useEffect } from "react";

/**
 * 同步「仍有工蜂在干活的蜂巢」蜂后会话路径。
 * 与 useRunningSessionsSync 一样必须挂在始终存活的根级组件上。
 */
export function useSwarmWorkingSync(): void {
	const setPaths = useSetAtom(swarmWorkingSessionPathsAtom);
	useEffect(() => {
		let settled = false;
		const unsubscribe = window.astravia.session.onSwarmWorkingChanged((paths) => {
			settled = true;
			setPaths(new Set(paths));
		});
		void window.astravia.session
			.listSwarmWorking()
			.then((paths) => {
				if (!settled) setPaths(new Set(paths));
			})
			.catch((error: unknown) => console.warn("[swarm-working] snapshot failed", error));
		return () => {
			settled = true;
			unsubscribe();
		};
	}, [setPaths]);
}
