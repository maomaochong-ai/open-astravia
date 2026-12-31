import { useMemo, type CSSProperties, type JSX } from "react";

/**
 * ANSI SGR 转义解析（终端/vitest 等命令输出里常见的 `\x1b[1m`、`\x1b[32m`、`\x1b[38;5;n]`）。
 *
 * 命令结果以 `<pre>{result}</pre>` 直出时，这些控制序列会原样显示成乱码（浏览器把 ESC
 * 画成不可见或豆腐块）。这里只把 SGR 样式还原成前景/背景/字重/斜体/下划线/删除线，
 * 其余 CSI（光标移动、清行、私有模式）与 OSC（标题、超链接）一律丢弃，保持纯文本内容。
 */
export interface AnsiStyle {
	readonly fg?: string;
	readonly bg?: string;
	readonly bold?: boolean;
	readonly dim?: boolean;
	readonly italic?: boolean;
	readonly underline?: boolean;
	readonly strike?: boolean;
	readonly inverse?: boolean;
}

export interface AnsiSpan {
	readonly text: string;
	readonly style: AnsiStyle;
}

const ANSI_16_VARS: readonly string[] = [
	"var(--term-black)",
	"var(--term-red)",
	"var(--term-green)",
	"var(--term-yellow)",
	"var(--term-blue)",
	"var(--term-magenta)",
	"var(--term-cyan)",
	"var(--term-white)",
	"var(--term-bright-black)",
	"var(--term-bright-red)",
	"var(--term-bright-green)",
	"var(--term-bright-yellow)",
	"var(--term-bright-blue)",
	"var(--term-bright-magenta)",
	"var(--term-bright-cyan)",
	"var(--term-bright-white)",
];

function cubeChannel(value: number): number {
	return value === 0 ? 0 : 55 + value * 40;
}

function colorFrom256(index: number): string {
	if (index < 16) return ANSI_16_VARS[index] ?? "inherit";
	if (index < 232) {
		const value = index - 16;
		const r = cubeChannel(Math.floor(value / 36));
		const g = cubeChannel(Math.floor((value % 36) / 6));
		const b = cubeChannel(value % 6);
		return `rgb(${r}, ${g}, ${b})`;
	}
	const gray = Math.min(255, 8 + (index - 232) * 10);
	return `rgb(${gray}, ${gray}, ${gray})`;
}

function without(style: AnsiStyle, keys: readonly (keyof AnsiStyle)[]): AnsiStyle {
	const next = { ...style };
	for (const key of keys) delete next[key];
	return next;
}

function applySgr(style: AnsiStyle, params: readonly number[]): AnsiStyle {
	let next: AnsiStyle = { ...style };
	const codes = params.length === 0 ? [0] : params;
	for (let index = 0; index < codes.length; index += 1) {
		const code = codes[index] ?? 0;
		if (code === 0) {
			next = {};
		} else if (code === 1) {
			next = { ...next, bold: true };
		} else if (code === 2) {
			next = { ...next, dim: true };
		} else if (code === 3) {
			next = { ...next, italic: true };
		} else if (code === 4) {
			next = { ...next, underline: true };
		} else if (code === 7) {
			next = { ...next, inverse: true };
		} else if (code === 9) {
			next = { ...next, strike: true };
		} else if (code === 22) {
			next = without(next, ["bold", "dim"]);
		} else if (code === 23) {
			next = without(next, ["italic"]);
		} else if (code === 24) {
			next = without(next, ["underline"]);
		} else if (code === 27) {
			next = without(next, ["inverse"]);
		} else if (code === 29) {
			next = without(next, ["strike"]);
		} else if (code >= 30 && code <= 37) {
			next = { ...next, fg: ANSI_16_VARS[code - 30] };
		} else if (code === 39) {
			next = without(next, ["fg"]);
		} else if (code >= 40 && code <= 47) {
			next = { ...next, bg: ANSI_16_VARS[code - 40] };
		} else if (code === 49) {
			next = without(next, ["bg"]);
		} else if (code >= 90 && code <= 97) {
			next = { ...next, fg: ANSI_16_VARS[code - 90 + 8] };
		} else if (code >= 100 && code <= 107) {
			next = { ...next, bg: ANSI_16_VARS[code - 100 + 8] };
		} else if (code === 38 || code === 48) {
			const target = code === 38 ? "fg" : "bg";
			const mode = codes[index + 1];
			if (mode === 5) {
				const colorIndex = codes[index + 2];
				if (colorIndex !== undefined) next = { ...next, [target]: colorFrom256(colorIndex) };
				index += 2;
			} else if (mode === 2) {
				const r = codes[index + 2];
				const g = codes[index + 3];
				const b = codes[index + 4];
				if (r !== undefined && g !== undefined && b !== undefined) {
					next = { ...next, [target]: `rgb(${r}, ${g}, ${b})` };
				}
				index += 4;
			}
		}
	}
	return next;
}

function parseNumber(part: string): number {
	if (part.length === 0) return 0;
	const parsed = Number.parseInt(part, 10);
	return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * SGR 参数既可用 `;` 分隔多个码，也可在一个码里用 `:` 带子参数：
 * `38:2::r:g:b`（带空颜色空间）、`38:2:r:g:b`、`38:5:n`、`48:...`、`4:3`。
 * 这里把冒号组归一成现有 applySgr 能消费的扁平码序列。
 */
function parseParams(raw: string): number[] {
	const payload = raw.replace(/^[?<>!]/, "");
	// CSI m / CSI 0m 的空参数按 SGR 规范等价于 0（重置）。
	if (payload.length === 0) return [0];
	const codes: number[] = [];
	for (const group of payload.split(";")) {
		if (!group.includes(":")) {
			codes.push(parseNumber(group));
			continue;
		}
		const parts = group.split(":").map(parseNumber);
		const head = parts[0] ?? 0;
		if (head === 38 || head === 48) {
			const mode = parts[1];
			if (mode === 5) {
				const colorIndex = parts[2];
				if (colorIndex !== undefined) codes.push(head, 5, colorIndex);
				continue;
			}
			if (mode === 2) {
				const rest = parts.slice(2);
				// 38:2:<cs>:<r>:<g>:<b>（冒号形式常带空颜色空间，解析后为空字段 0）或旧的 38:2:<r>:<g>:<b>；
				// 两者最后三个字段都是 RGB。
				const rgb = rest.slice(-3);
				if (rgb.length === 3 && rest.length >= 3) codes.push(head, 2, rgb[0] ?? 0, rgb[1] ?? 0, rgb[2] ?? 0);
				continue;
			}
			// 其他冒号子参数模式（如 underline color）暂不支持，整组忽略而不是误当颜色。
			continue;
		}
		if (head === 4) {
			codes.push(parts[1] === 0 ? 24 : 4);
			continue;
		}
		if (head === 0) {
			codes.push(0);
			continue;
		}
		// 其余未知冒号子参数忽略，保留基础属性不被误解。
	}
	return codes;
}

/** 括号内是否为合法 CSI 参数（数字、分号、私有模式前缀）。 */
function isCsiPayload(payload: string): boolean {
	return /^[0-9;:?<>!=]*$/.test(payload);
}

function isCsiFinal(code: number): boolean {
	return code >= 0x40 && code <= 0x7e;
}

function sameStyle(a: AnsiStyle, b: AnsiStyle): boolean {
	return (
		a.fg === b.fg &&
		a.bg === b.bg &&
		a.bold === b.bold &&
		a.dim === b.dim &&
		a.italic === b.italic &&
		a.underline === b.underline &&
		a.strike === b.strike &&
		a.inverse === b.inverse
	);
}

/** 拆出纯文本片段与 SGR 样式；其他控制序列丢弃。 */
export function parseAnsi(input: string): readonly AnsiSpan[] {
	if (!input) return [];
	const spans: AnsiSpan[] = [];
	let buffer = "";
	let style: AnsiStyle = {};
	const flush = (): void => {
		if (buffer.length === 0) return;
		const previous = spans.at(-1);
		if (previous && sameStyle(previous.style, style)) {
			spans[spans.length - 1] = { text: previous.text + buffer, style: previous.style };
		} else {
			spans.push({ text: buffer, style });
		}
		buffer = "";
	};
	let index = 0;
	while (index < input.length) {
		const code = input.charCodeAt(index);
		if (code === 0x1b || code === 0x9b) {
			// OSC: ESC ] ... BEL / ST
			if (code === 0x1b && input[index + 1] === "]") {
				let cursor = index + 2;
				while (cursor < input.length) {
					if (input[cursor] === "\u0007") {
						cursor += 1;
						break;
					}
					if (input[cursor] === "\u001b" && input[cursor + 1] === "\\") {
						cursor += 2;
						break;
					}
					cursor += 1;
				}
				index = cursor;
				continue;
			}
			// ESC 后紧跟单字节控制序列（ESC ( B、ESC =、ESC M 等）
			const nextChar = input[index + 1];
			if (code === 0x1b && nextChar !== "[" && nextChar !== undefined) {
				index += nextChar === "(" || nextChar === ")" || nextChar === "#" ? 3 : 2;
				continue;
			}
			const csi = code === 0x9b || (code === 0x1b && nextChar === "[");
			if (csi) {
				const start = index + (code === 0x9b ? 1 : 2);
				let cursor = start;
				while (cursor < input.length && !isCsiFinal(input.charCodeAt(cursor))) cursor += 1;
				const payload = input.slice(start, cursor);
				const final = input[cursor];
				index = cursor + 1;
				if (final === "m" && isCsiPayload(payload)) {
					flush();
					style = applySgr(style, parseParams(payload));
				}
				continue;
			}
			index += 1;
			continue;
		}
		if (code === 0x0d || code === 0x07 || code === 0x08) {
			// 进度条用 `\r` 回退覆盖同一行；纯文本里保留只会让整行重叠，直接丢弃。
			index += 1;
			continue;
		}
		buffer += input[index];
		index += 1;
	}
	flush();
	return spans;
}

function styleToCss(style: AnsiStyle): CSSProperties | undefined {
	if (
		style.fg === undefined &&
		style.bg === undefined &&
		!style.bold &&
		!style.dim &&
		!style.italic &&
		!style.underline &&
		!style.strike &&
		!style.inverse
	) {
		return undefined;
	}
	const css: CSSProperties = {};
	const foreground = style.fg ?? (style.inverse ? "var(--background)" : undefined);
	const background = style.bg ?? (style.inverse ? "var(--foreground)" : undefined);
	if (foreground) css.color = foreground;
	if (background) css.backgroundColor = background;
	if (style.bold) css.fontWeight = 600;
	if (style.dim) css.opacity = 0.72;
	if (style.italic) css.fontStyle = "italic";
	if (style.underline || style.strike) {
		css.textDecoration = [style.underline ? "underline" : "", style.strike ? "line-through" : ""]
			.filter(Boolean)
			.join(" ");
	}
	return css;
}

/** 把带 ANSI 转义命令输出渲染成带样式的文本；无转义时只输出单个文本节点。 */
export function AnsiText({ text }: { readonly text: string }): JSX.Element {
	const spans = useMemo(() => parseAnsi(text), [text]);
	if (spans.length === 0) return <>{text}</>;
	return (
		<>
			{spans.map((span, index) => {
				const css = styleToCss(span.style);
				return css ? (
					<span key={index} style={css}>
						{span.text}
					</span>
				) : (
					<span key={index}>{span.text}</span>
				);
			})}
		</>
	);
}
