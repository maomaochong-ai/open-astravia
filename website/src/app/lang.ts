import { useSyncExternalStore } from "react";

/**
 * 站点语言：只支持中 / 英两档，存 localStorage。
 *
 * 与主题同一个模式（模块级 store + useSyncExternalStore），原因也一样：
 * 语言是站点级状态，页头切换按钮、页面文案、<html lang> 与 document.title
 * 必须同时更新，各自持一份 useState 会切不干净。
 */
export type Lang = "zh" | "en";

const LANG_KEY = "astravia-lang";

function readLang(): Lang {
	const stored = document.documentElement.dataset.lang;
	if (stored === "zh" || stored === "en") return stored;
	// 没有存过就跟随浏览器：中文环境给中文，其余一律英文
	return typeof navigator !== "undefined" && /^zh\b/i.test(navigator.language) ? "zh" : "en";
}

let current: Lang = typeof document === "undefined" ? "zh" : readLang();
const listeners = new Set<() => void>();

function emit() {
	for (const listener of listeners) listener();
}

function applyLang(next: Lang, persist: boolean) {
	current = next;
	if (typeof document !== "undefined") {
		document.documentElement.dataset.lang = next;
		document.documentElement.lang = next === "zh" ? "zh-CN" : "en";
	}
	if (persist) {
		try {
			localStorage.setItem(LANG_KEY, next);
		} catch {
			// 隐私模式下不可写：本次会话内仍然生效
		}
	}
	emit();
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

/** 客户端脚本已定过首帧；这里只补 html lang。 */
export function initLang() {
	applyLang(readLang(), false);
}

export function useLang() {
	const lang = useSyncExternalStore(
		subscribe,
		() => current,
		() => "zh" as Lang,
	);
	return {
		lang,
		setLang: (next: Lang) => applyLang(next, true),
		toggle: () => applyLang(current === "zh" ? "en" : "zh", true),
	};
}

/** 取当前语言的字符串：`t({ zh: "下载", en: "Download" })`。 */
export function pick(lang: Lang, text: { zh: string; en: string }): string {
	return lang === "zh" ? text.zh : text.en;
}

export type LocalizedText = { zh: string; en: string };
