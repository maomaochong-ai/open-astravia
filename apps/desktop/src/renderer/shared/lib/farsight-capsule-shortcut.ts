/** 千里眼悬浮胶囊的全局快捷键切换：只读写共享偏好键并广播事件，不依赖插件已激活。 */

const HIDDEN_KEY = "astravia.farsight.hidden";
const PREFS_EVENT = "astravia:farsight-prefs-changed";

export function toggleFarsightCapsuleVisibility(): boolean {
	let hidden = false;
	try {
		hidden = window.localStorage.getItem(HIDDEN_KEY) === "1";
	} catch {
		hidden = false;
	}
	const nextHidden = !hidden;
	try {
		window.localStorage.setItem(HIDDEN_KEY, nextHidden ? "1" : "0");
	} catch {
		// 受限环境忽略写入失败。
	}
	try {
		window.dispatchEvent(new CustomEvent(PREFS_EVENT));
	} catch {
		// ignore
	}
	return !nextHidden;
}
