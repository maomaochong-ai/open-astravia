import { monoTheme } from "../renderer/shared/theme/themes/mono";
import { TOKEN_CSS_VAR } from "../renderer/shared/theme/tokens";
import type { ViewMode } from "./protocol";

/**
 * 手机页面的主题：桌面默认主题（mono）在当前明暗下的 token，写在根元素上，与桌面渲染进程
 * `shared/theme/apply.ts` 的做法一致。`render` 只告知明暗，不带主题 id。
 */

// 桌面字体表头部是 macOS 字体，其余平台靠回落；手机直接用系统字体，中文落到系统自带的黑体。
const MOBILE_FONT_SANS =
	'system-ui, -apple-system, "PingFang SC", "Noto Sans CJK SC", "Noto Sans SC", Roboto, "Helvetica Neue", sans-serif';

export function applyMode(mode: ViewMode, root: HTMLElement = document.documentElement): void {
	const tokens = mode === "dark" ? monoTheme.dark : monoTheme.light;
	root.setAttribute("data-mode", mode);
	root.setAttribute("data-theme", monoTheme.id);
	for (const key of Object.keys(TOKEN_CSS_VAR) as (keyof typeof tokens)[]) {
		root.style.setProperty(TOKEN_CSS_VAR[key], String(tokens[key] ?? ""));
	}
	(root.style as unknown as { setProperty(name: string, value: string): void }).setProperty(
		(TOKEN_CSS_VAR as Record<string, string>).fontSans ?? "--font-sans",
		MOBILE_FONT_SANS,
	);
}
