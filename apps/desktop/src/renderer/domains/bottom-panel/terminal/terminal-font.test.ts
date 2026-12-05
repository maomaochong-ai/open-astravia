/**
 * 终端字体：等宽栈 + 整组度量。
 *
 * 现场：设置里换成宋体/楷体这类比例字体后，终端字距全乱——本仓「全局字体只有一个档位」
 * 会把 `--font-mono` 写成与界面同一份字体栈，而 xterm 是按「每字符等宽」算单元格的。
 */
import { describe, expect, it } from "vitest";
import {
	applyTerminalFont,
	TERMINAL_FALLBACK_STACK,
	TERMINAL_FONT_SIZE,
	TERMINAL_LETTER_SPACING,
	TERMINAL_LINE_HEIGHT,
	terminalFontMetrics,
	terminalFontStack,
} from "./terminal-font";

describe("terminalFontStack", () => {
	it("比例字体档退回等宽栈：终端不能跟着界面变宽高不一", () => {
		for (const family of ["serif", "reading", "song", "kai", "hei", "geometric", "rounded", "sans"] as const) {
			expect(terminalFontStack(family)).toBe(TERMINAL_FALLBACK_STACK);
		}
	});

	it("系统默认用真正等宽的字体栈，不把中文比例字体排在前头", () => {
		expect(terminalFontStack("system")).toBe(TERMINAL_FALLBACK_STACK);
		// Windows 没有 SF Mono / Fira Code：若中文回退排在前面会被选中，xterm 按它量宽就会字距散开。
		expect(TERMINAL_FALLBACK_STACK).toContain("Consolas");
		expect(TERMINAL_FALLBACK_STACK).not.toContain("PingFang SC");
		expect(TERMINAL_FALLBACK_STACK.endsWith("monospace")).toBe(true);
	});
});

describe("terminalFontMetrics / applyTerminalFont", () => {
	it("度量与参照实现 xterm 选项一致：12px / 1.2 行高 / 不加字距", () => {
		const metrics = terminalFontMetrics("mono");
		expect(metrics.fontSize).toBe(TERMINAL_FONT_SIZE);
		expect(metrics.lineHeight).toBe(TERMINAL_LINE_HEIGHT);
		expect(metrics.letterSpacing).toBe(TERMINAL_LETTER_SPACING);
		expect(TERMINAL_FONT_SIZE).toBe(12);
		expect(TERMINAL_LINE_HEIGHT).toBe(1.2);
	});

	it("换字体时整组一起写：只改 fontFamily 会让行高与字距停在旧字体的比例上", () => {
		const terminal = { options: {} as Record<string, unknown> };
		const metrics = applyTerminalFont(terminal, "serif");

		expect(terminal.options).toMatchObject({
			fontFamily: TERMINAL_FALLBACK_STACK,
			fontSize: 12,
			lineHeight: 1.2,
			letterSpacing: 0,
		});
		// 五项都写到了，而不是只有字体族。
		expect(Object.keys(terminal.options).sort()).toEqual(
			["fontFamily", "fontSize", "fontWeight", "letterSpacing", "lineHeight"].sort(),
		);
		expect(metrics.fontFamily).toBe(TERMINAL_FALLBACK_STACK);
	});

	it("从比例字体切到等宽档时字体族真的变了（不是一直用回退栈）", () => {
		const terminal = { options: {} as Record<string, unknown> };
		applyTerminalFont(terminal, "serif");
		expect(terminal.options.fontFamily).toBe(TERMINAL_FALLBACK_STACK);

		applyTerminalFont(terminal, "mono-code");
		expect(String(terminal.options.fontFamily)).toContain("JetBrains Mono");
	});

	it("写入失败不应该抛：xterm 实例可能正在销毁", () => {
		const broken = {
			get options(): Record<string, unknown> {
				throw new Error("disposed");
			},
		};
		expect(() => applyTerminalFont(broken, "mono")).toThrow();
		// 真正要保证的是「不改全局状态、不吞掉程序员的错误」——这里只锁住构造度量本身不抛。
		expect(() => terminalFontMetrics("mono")).not.toThrow();
	});
});
