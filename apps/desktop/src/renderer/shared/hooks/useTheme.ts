import { i18n } from "@shared/i18n";
import { useAtomValue, useSetAtom } from "jotai";
import { useCallback, useEffect, useMemo } from "react";
import type { DesktopThemeSnapshot } from "../../../preload/api-types/theme";
import { cursorStyleAtom, resolvedThemeAtom, type ThemeMode, themeModeAtom, themeNameAtom } from "../store/atoms";
import {
	applyTheme,
	MODE_STORAGE_KEY,
	type ResolvedMode,
	resolveThemeMode,
	storeThemeId,
	THEME_STORAGE_KEY,
	type ThemeTransitionOptions,
	whenThemeRevealed,
	withThemeTransition,
} from "../theme/apply";
import { getStoredCursorStyle, setStoredCursorStyle } from "../theme/cursor";
import { followThemePairingAtom } from "../theme/theme-pairing";
import { DEFAULT_THEME_ID, getTheme, listThemes, resolveThemeId, themeLabel } from "../theme/themes";

function getThemeSnapshot(): DesktopThemeSnapshot {
	const storedMode = localStorage.getItem(MODE_STORAGE_KEY);
	const storedThemeId = localStorage.getItem(THEME_STORAGE_KEY);
	const root = document.documentElement;
	const resolvedMode = root.getAttribute("data-mode");
	return {
		mode: storedMode === "light" || storedMode === "dark" || storedMode === "auto" ? storedMode : "dark",
		themeId: resolveThemeId(storedThemeId && storedThemeId.length > 0 ? storedThemeId : DEFAULT_THEME_ID),
		resolved: resolvedMode === "light" || resolvedMode === "dark" ? resolvedMode : null,
		appliedThemeId: root.getAttribute("data-theme"),
		cursorStyle: getStoredCursorStyle(),
	};
}

/**
 * 换主题的唯一写入口：立即记下选择，返回「更新界面状态」的函数，由调用方放进过渡动画里执行。
 * 主题搭配只在真的换了主题时跟着变，重选当前主题不会覆盖用户单独改过的背景与装饰件。
 */
function useStageThemeName(): (themeId: string) => () => void {
	const setThemeNameAtom = useSetAtom(themeNameAtom);
	const followPairing = useSetAtom(followThemePairingAtom);
	return useCallback(
		(themeId: string) => {
			const changed = localStorage.getItem(THEME_STORAGE_KEY) !== themeId;
			storeThemeId(themeId);
			return () => {
				setThemeNameAtom(themeId);
				if (changed) followPairing(getTheme(themeId).pairing);
			};
		},
		[followPairing, setThemeNameAtom],
	);
}

export interface ThemeActions {
	setMode: (
		newMode: ThemeMode,
		transitionOptions?: ThemeTransitionOptions,
		themeNameOverride?: string,
	) => Promise<void>;
	setThemeName: (name: string, transitionOptions?: ThemeTransitionOptions) => void;
}

/**
 * 只暴露稳定写操作，不订阅主题 atom。
 * 根布局、桥接器等只需要发起切换的调用方不会再因主题变化整棵重渲染。
 */
export function useThemeActions(): ThemeActions {
	const setModeAtom = useSetAtom(themeModeAtom);
	const setResolved = useSetAtom(resolvedThemeAtom);
	const stageThemeName = useStageThemeName();

	const setMode = useCallback(
		(newMode: ThemeMode, transitionOptions?: ThemeTransitionOptions, themeNameOverride?: string): Promise<void> => {
			localStorage.setItem(MODE_STORAGE_KEY, newMode);
			const resolved = resolveThemeMode(newMode);
			const nextThemeName = resolveThemeId(
				themeNameOverride ?? localStorage.getItem(THEME_STORAGE_KEY) ?? DEFAULT_THEME_ID,
			);

			// 页面颜色必须立即响应点击；nativeTheme / vibrancy 通过唯一的控制器异步跟进。
			withThemeTransition(() => {
				setModeAtom(newMode);
				setResolved(resolved);
				applyTheme(resolved, nextThemeName);
			}, transitionOptions);
			return Promise.resolve();
		},
		[setModeAtom, setResolved],
	);

	const setThemeName = useCallback(
		(name: string, transitionOptions?: ThemeTransitionOptions) => {
			const nextName = resolveThemeId(name);
			const appliedMode = document.documentElement.getAttribute("data-mode");
			const resolved =
				appliedMode === "light" || appliedMode === "dark"
					? appliedMode
					: resolveThemeMode((localStorage.getItem(MODE_STORAGE_KEY) as ThemeMode | null) ?? "dark");
			const showThemeName = stageThemeName(nextName);
			const onlyMode = getTheme(nextName).onlyMode;
			if (onlyMode && onlyMode !== resolved) {
				// 只有一种明暗的主题在另一种明暗下看不出变化，选中它就切到它能用的那一种。
				showThemeName();
				void setMode(onlyMode, transitionOptions, nextName);
				return;
			}
			withThemeTransition(() => {
				showThemeName();
				applyTheme(resolved, nextName);
			}, transitionOptions);
		},
		[setMode, stageThemeName],
	);

	return useMemo(() => ({ setMode, setThemeName }), [setMode, setThemeName]);
}

export function useTheme() {
	const mode = useAtomValue(themeModeAtom);
	const resolved = useAtomValue(resolvedThemeAtom);
	const themeName = useAtomValue(themeNameAtom);
	const { setMode, setThemeName } = useThemeActions();

	return { mode, resolved, themeName, setMode, setThemeName };
}

/** 全局主题生命周期。只能由应用根部的 ThemeController 挂载一次。 */
export function useThemeController(): void {
	const mode = useAtomValue(themeModeAtom);
	const setResolved = useSetAtom(resolvedThemeAtom);
	const stageThemeName = useStageThemeName();
	const setCursorStyleAtom = useSetAtom(cursorStyleAtom);
	const { setMode, setThemeName } = useThemeActions();

	// applyInitialTheme() 已在 React 挂载前完成页面着色。这里仅异步同步 nativeTheme，
	// auto 模式再用原生结果校正 matchMedia 的同步预估。
	useEffect(() => {
		let cancelled = false;
		async function syncWithNative() {
			if (mode !== "auto") {
				setResolved(mode);
				// 翻转 nativeTheme 会让所有窗口重算整页样式、重绘毛玻璃：等揭示动画播完再做。
				await whenThemeRevealed();
				if (cancelled) return;
				await window.astravia.theme.set(mode).catch(() => {});
				return;
			}

			await window.astravia.theme.set("system").catch(() => {});
			let resolved: ResolvedMode;
			try {
				const native = await window.astravia.theme.getNative();
				resolved = native.shouldUseDarkColors ? "dark" : "light";
			} catch {
				resolved = resolveThemeMode("auto");
			}
			if (cancelled || localStorage.getItem(MODE_STORAGE_KEY) !== "auto") return;
			const currentTheme = resolveThemeId(localStorage.getItem(THEME_STORAGE_KEY) ?? DEFAULT_THEME_ID);
			setResolved(resolved);
			applyTheme(resolved, currentTheme);
		}
		void syncWithNative();
		return () => {
			cancelled = true;
		};
	}, [mode, setResolved]);

	// 监听原生主题变化（auto 模式下才响应）。
	useEffect(() => {
		const unsubscribe = window.astravia.theme.onNativeChanged((info) => {
			const current = (localStorage.getItem(MODE_STORAGE_KEY) as ThemeMode | null) ?? "dark";
			if (current !== "auto") return;
			const r: ResolvedMode = info.shouldUseDarkColors ? "dark" : "light";
			const currentTheme = resolveThemeId(localStorage.getItem(THEME_STORAGE_KEY) ?? DEFAULT_THEME_ID);
			setResolved(r);
			applyTheme(r, currentTheme);
		});
		return unsubscribe;
	}, [setResolved]);

	useEffect(() => {
		return window.astravia.theme.onModeRequested(({ mode: requestedMode }) => {
			void setMode(requestedMode);
		});
	}, [setMode]);

	useEffect(() => {
		return window.astravia.theme.onChangeRequested(async ({ mode: requestedMode, themeId, cursorStyle }) => {
			if (cursorStyle !== undefined) {
				setStoredCursorStyle(cursorStyle);
				setCursorStyleAtom(cursorStyle);
			}
			if (requestedMode !== undefined) {
				if (typeof themeId === "string") {
					const nextThemeId = resolveThemeId(themeId);
					stageThemeName(nextThemeId)();
					await setMode(requestedMode, undefined, nextThemeId);
					return getThemeSnapshot();
				}
				await setMode(requestedMode, undefined, themeId);
				return getThemeSnapshot();
			}
			if (typeof themeId === "string") {
				setThemeName(themeId);
			}
			return getThemeSnapshot();
		});
	}, [setCursorStyleAtom, setMode, setThemeName, stageThemeName]);

	useEffect(() => {
		return window.astravia.theme.onStateRequested(getThemeSnapshot);
	}, []);

	useEffect(() => {
		return window.astravia.theme.onHelpRequested(() => ({
			state: getThemeSnapshot(),
			themes: listThemes().map((theme) => ({ id: theme.id, label: themeLabel(theme, i18n.t) })),
		}));
	}, []);
}
