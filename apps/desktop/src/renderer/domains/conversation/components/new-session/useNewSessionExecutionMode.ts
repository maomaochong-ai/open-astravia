import { type SessionExecutionMode, sessionExecutionModeAtom } from "@shared/store/atoms";
import { useAtom } from "jotai";
import { useEffect } from "react";

/**
 * 新会话页的执行模式。sessionExecutionModeAtom 还留着上一个会话的模式，进入页面时要换回默认值，
 * 否则从一个完全访问的旧会话点「新建」，新会话也会是完全访问。
 */
export function useNewSessionExecutionMode(): SessionExecutionMode {
	const [mode, setMode] = useAtom(sessionExecutionModeAtom);
	useEffect(() => {
		let cancelled = false;
		void window.astravia.config.get().then((config) => {
			if (!cancelled && config.defaultExecutionMode) setMode(config.defaultExecutionMode);
		});
		return () => {
			cancelled = true;
		};
	}, [setMode]);
	return mode;
}
