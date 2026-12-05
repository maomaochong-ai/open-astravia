/**
 * 终端用哪套字体、按哪组度量排字。
 *
 * 这里的取舍来自一个真实现场：设置里换了「宋体 / 楷体」这种比例字体后，终端字距全乱。
 * 原因是本仓「全局字体只有一个档位」——`--font-mono` 被写成与 `--font-sans` 同一份字体栈，
 * 而 xterm 是按「每个字符等宽」来算单元格的：给它一比例字体，它量出的字宽与行高就对不上，
 * 列与列互相压字。
 *
 * 所以终端只认等宽栈：
 * - 用户选的就是等宽档（mono / mono-code），或没选（system，交给样式表默认的等宽栈）时用它；
 * - 选了比例字体时，退回 `TERMINAL_FALLBACK_STACK`——与样式表 `--font-mono` 的默认值同源，
 *   保证中英文都有回退，且每一档都能被 xterm 正确量宽。
 *
 * 度量与参照实现 v0.6.34 的 xterm 选项一致（12px / 1.2 行高 / 不加字距 / 常规字重）：
 * 换字体时**整组一起写**，因为只改 fontFamily 会让行高与字距停在旧字体的比例上。
 */
import { MONO_FALLBACK_STACK, monoFontStack, type UiFontFamily } from "@shared/theme/ui-font";

/**
 * 等宽回退栈。
 *
 * 只是 {@link MONO_FALLBACK_STACK} 的别名：`--font-mono`、代码块与终端必须是同一份栈，
 * 否则同一段代码在编辑器与终端里字宽不同。单一来源在 `ui-font.ts`。
 */
export const TERMINAL_FALLBACK_STACK = MONO_FALLBACK_STACK;

export const TERMINAL_FONT_SIZE = 12;
export const TERMINAL_LINE_HEIGHT = 1.2;
export const TERMINAL_LETTER_SPACING = 0;
export const TERMINAL_FONT_WEIGHT = "normal" as const;

/** 终端该用的字体栈：等宽档跟随用户选择，比例字体档退回等宽回退栈。 */
export function terminalFontStack(family: UiFontFamily): string {
	return monoFontStack(family);
}

/** 一组完整的 xterm 字体度量：换字体时整组写，避免行高 / 字距停在旧字体的比例上。 */
export interface TerminalFontMetrics {
	fontFamily: string;
	fontSize: number;
	lineHeight: number;
	letterSpacing: number;
	/** xterm 的 FontWeight 是字符串字面量并集（normal / bold / 100…900）。 */
	fontWeight: "normal";
}

export function terminalFontMetrics(family: UiFontFamily): TerminalFontMetrics {
	return {
		fontFamily: terminalFontStack(family),
		fontSize: TERMINAL_FONT_SIZE,
		lineHeight: TERMINAL_LINE_HEIGHT,
		letterSpacing: TERMINAL_LETTER_SPACING,
		fontWeight: TERMINAL_FONT_WEIGHT,
	};
}

/**
 * 只要求「能接一组字体度量」的最小接口：xterm 的 `options` 可读可写，替身也这么做。
 * `fontWeight` 写成 `unknown` 是因为 xterm 自己的类型是 `FontWeight`（字符串与数字的并集），
 * 这里只关心「能写进去」，不重定义它。
 */
export interface TerminalFontTarget {
	readonly options: {
		fontFamily?: string;
		fontSize?: number;
		lineHeight?: number;
		letterSpacing?: number;
		fontWeight?: unknown;
	};
}

/** 把整组度量写给一个 xterm 实例。 */
export function applyTerminalFont(terminal: TerminalFontTarget, family: UiFontFamily): TerminalFontMetrics {
	const metrics = terminalFontMetrics(family);
	terminal.options.fontFamily = metrics.fontFamily;
	terminal.options.fontSize = metrics.fontSize;
	terminal.options.lineHeight = metrics.lineHeight;
	terminal.options.letterSpacing = metrics.letterSpacing;
	terminal.options.fontWeight = metrics.fontWeight;
	return metrics;
}
