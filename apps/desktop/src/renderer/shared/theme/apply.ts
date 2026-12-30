import type { ThemeColorOverrides } from "@astravia-org/theme-sdk/appearance";
import { DEFAULT_THEME_ID, getTheme, resolveThemeId } from "./themes";
import { cachePluginTheme, isPluginThemeId, PLUGIN_THEME_CACHE_KEY } from "./themes/plugin-themes";
import { TOKEN_CSS_VAR, type TokenSet } from "./tokens";
import { syncWindowBackground } from "./window-background";

export type ThemeMode = "light" | "dark" | "auto";
export type ResolvedMode = "light" | "dark";

export const MODE_STORAGE_KEY = "astravia-theme";
export const THEME_STORAGE_KEY = "astravia-color-theme";

/** 记住用户选的主题。选中插件主题时连同颜色一起存，下次启动与其他窗口才能同步上色。 */
export function storeThemeId(themeId: string): void {
	cachePluginTheme(themeId);
	localStorage.setItem(THEME_STORAGE_KEY, themeId);
}

/** 供没有挂载 ThemeController 的窗口判断一次 storage 事件是否影响配色。 */
export function isThemeStorageKey(key: string | null): boolean {
	return key === MODE_STORAGE_KEY || key === THEME_STORAGE_KEY || key === PLUGIN_THEME_CACHE_KEY;
}

let activeThemeColorOverrides: ThemeColorOverrides | undefined;

export function setThemeColorOverrides(overrides?: ThemeColorOverrides): void {
	activeThemeColorOverrides = overrides;
}

function writeTokens(tokens: TokenSet): void {
	const style = document.documentElement.style;
	for (const key of Object.keys(TOKEN_CSS_VAR) as (keyof TokenSet)[]) {
		const value = tokens[key];
		if (value !== undefined) style.setProperty(TOKEN_CSS_VAR[key], value);
	}
}

export function applyTheme(mode: ResolvedMode, themeId: string): void {
	const theme = getTheme(themeId);
	const baseTokens = mode === "dark" ? theme.dark : theme.light;
	const tokens: TokenSet = {
		...baseTokens,
		...activeThemeColorOverrides?.common,
		...activeThemeColorOverrides?.[mode],
	};
	const root = document.documentElement;
	root.setAttribute("data-mode", mode);
	root.setAttribute("data-theme", theme.id);
	writeTokens(tokens);
	syncWindowBackground(tokens.background);
}

export function resolveThemeMode(mode: ThemeMode): ResolvedMode {
	if (mode === "auto") {
		return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
	}
	return mode;
}

export function applyStoredTheme(): void {
	const mode = (localStorage.getItem(MODE_STORAGE_KEY) as ThemeMode | null) ?? "dark";
	const rawThemeId = localStorage.getItem(THEME_STORAGE_KEY) ?? DEFAULT_THEME_ID;
	const themeId = resolveThemeId(rawThemeId);
	// 插件停用或还没加载时只是暂时回落默认主题，不能覆盖用户的选择，重新启用后要能恢复。
	if (themeId !== rawThemeId && !isPluginThemeId(rawThemeId)) {
		localStorage.setItem(THEME_STORAGE_KEY, themeId);
	}
	applyTheme(resolveThemeMode(mode), themeId);
}

// 启动时同步调用：在 React 挂载前把主题写入 inline style，避免冷启动闪烁。
// mode = "auto" 时优先用 window.matchMedia 推测（同步、不依赖 IPC）。
export function applyInitialTheme(): void {
	applyStoredTheme();
}

const TRANSITION_CLASS = "theme-transitioning";
/**
 * 明暗切换期间打在 `<html>` 上。原生 vibrancy 由主进程翻转 nativeTheme 驱动，
 * 既动不了也进不了 View Transition 快照，会比页面动画早一步瞬变；
 * 切换期间先把毛玻璃区域改成不透明遮住它，结束后再淡回半透明（见 styles.css）。
 */
const TRANSITION_ATTR = "data-theme-transition";
const TRANSITION_MS = 180;
const VIEW_TRANSITION_MS = 620;
let transitionTimer: number | null = null;
let viewTransitionSequence = 0;
let revealFinished: Promise<void> = Promise.resolve();

/**
 * 圆形揭示播完（没有在播则立即）兑现。会让整页重算样式或占住主进程的收尾工作，
 * 例如翻转 nativeTheme，要等它：揭示每帧都经过主线程，中途插进来就会掉帧。
 */
export function whenThemeRevealed(): Promise<void> {
	return revealFinished;
}

export interface ThemeTransitionOptions {
	x?: number;
	y?: number;
}

function prefersReducedMotion(): boolean {
	return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function runFallbackTransition(root: HTMLElement, fn: () => void): void {
	root.classList.add(TRANSITION_CLASS);
	root.setAttribute(TRANSITION_ATTR, "");
	fn();
	if (transitionTimer !== null) {
		window.clearTimeout(transitionTimer);
	}
	transitionTimer = window.setTimeout(() => {
		root.classList.remove(TRANSITION_CLASS);
		root.removeAttribute(TRANSITION_ATTR);
		transitionTimer = null;
	}, TRANSITION_MS);
}

/**
 * 圆写成「圆角等于半径的正方形」：合成器能直接裁圆角矩形，而 circle() 要另画一张整窗大小的遮罩，
 * 并且逐帧重新光栅化。
 */
function circleClip(x: number, y: number, radius: number): string {
	const right = window.innerWidth - x;
	const bottom = window.innerHeight - y;
	return `inset(${y - radius}px ${right - radius}px ${bottom - radius}px ${x - radius}px round ${radius}px)`;
}

function animateThemeReveal(root: HTMLElement, x: number, y: number, endRadius: number): void {
	root.animate([{ clipPath: circleClip(x, y, 0) }, { clipPath: circleClip(x, y, endRadius) }], {
		duration: VIEW_TRANSITION_MS,
		easing: "ease-in-out",
		fill: "both",
		pseudoElement: "::view-transition-new(root)",
	});
}

// 切换主题/模式时优先使用 View Transition 做圆形揭示；不支持时回退为颜色过渡。
export function withThemeTransition(fn: () => void, options: ThemeTransitionOptions = {}): void {
	const root = document.documentElement;
	if (!("startViewTransition" in document) || prefersReducedMotion()) {
		runFallbackTransition(root, fn);
		return;
	}

	const x = options.x ?? window.innerWidth / 2;
	const y = options.y ?? window.innerHeight / 2;
	const endRadius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
	const sequence = ++viewTransitionSequence;
	let markRevealed = (): void => {};
	revealFinished = new Promise((resolve) => {
		markRevealed = resolve;
	});
	const transition = document.startViewTransition(() => {
		// 旧页面快照完成后再启用隔离，让 transition:none 与新主题在同一次样式计算中生效。
		root.setAttribute(TRANSITION_ATTR, "");
		fn();
	});

	// 直接动画 View Transition 伪元素，避免把坐标写成会继承到整棵 DOM 的根节点变量。
	// ready 在伪元素树创建后、首次绘制前兑现，因此圆形揭示不会闪出未裁剪的新页面。
	void transition.ready
		.then(() => {
			if (sequence === viewTransitionSequence) {
				animateThemeReveal(root, x, y, endRadius);
			}
		})
		.catch(() => {});

	const cleanup = () => {
		// 新切换会让旧 View Transition 提前结束；旧任务不能清掉新任务仍需的隔离状态。
		if (sequence === viewTransitionSequence) {
			root.removeAttribute(TRANSITION_ATTR);
		}
		markRevealed();
	};
	void transition.finished.then(cleanup, cleanup);
}
