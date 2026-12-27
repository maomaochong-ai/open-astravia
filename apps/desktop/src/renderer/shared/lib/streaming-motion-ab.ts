import {
	getStreamingMotion,
	type StreamingMotion,
	setStreamingMotionOverride,
} from "@astravia-org/theme-ui/shared/streaming-motion";

const STORAGE_KEY = "vetta:streaming-motion-ab";

function readChoice(): StreamingMotion | null {
	const stored = localStorage.getItem(STORAGE_KEY);
	return stored === "smooth" || stored === "classic" ? stored : null;
}

/**
 * 仅开发期：会话流动效的 A/B 开关。控制台执行 `__streamingMotion("classic")` 用旧效果、
 * `__streamingMotion("smooth")` 用新效果、`__streamingMotion("auto")` 恢复自动；不带参数返回当前效果。
 * 选择跨刷新保留。淡入与工具动效立即切换，段落冻结与入场方式对之后出现的内容生效。
 */
export function installStreamingMotionAb(): void {
	setStreamingMotionOverride(readChoice());
	const target = window as unknown as { __streamingMotion?: (choice?: StreamingMotion | "auto") => StreamingMotion };
	target.__streamingMotion = (choice) => {
		if (choice === "auto") localStorage.removeItem(STORAGE_KEY);
		else if (choice) localStorage.setItem(STORAGE_KEY, choice);
		if (choice) setStreamingMotionOverride(readChoice());
		return getStreamingMotion();
	};
}
