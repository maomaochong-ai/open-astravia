import type { Extension } from "mdast-util-from-markdown";
import type { Tokenizer } from "micromark-util-types";
import type { Processor } from "unified";

declare module "micromark-util-types" {
	interface TokenTypeMap {
		astraviaMath: "astraviaMath";
		astraviaMathData: "astraviaMathData";
	}
}

type State = ReturnType<Tokenizer> | undefined;

/** micromark 的行尾编码：CRLF、LF、CR 都是负数，与普通字符码区分。 */
const isLineEnding = (code: number | null): boolean => code !== null && code < -2;

/**
 * 行尾必须落进它自己的 `lineEnding` token：micromark 按行切分文本块，
 * 一个把行尾吞进自己 token 的构造会破坏那次切分——公式一旦跨行就会抛
 * RangeError（splice buffer 越界）或直接死循环，整个会话页变空且重开也打不开。
 *
 * 所以数据段遇到行尾先 `exit`，把行尾交给 `between` 单独 `enter`/`exit`。
 */
const tokenize: Tokenizer = (effects, ok, nok) => {
	let closing = 41;
	let count = 0;
	return start;
	function start(code: number | null) {
		effects.enter("astraviaMath");
		effects.consume(code);
		return delimiter;
	}
	function delimiter(code: number | null) {
		if (code !== 40 && code !== 91) return nok(code);
		closing = code === 40 ? 41 : 93;
		effects.consume(code);
		return between;
	}
	function between(code: number | null): State {
		// 输入到头时外层 token 还开着：先关掉再失败，否则 micromark 会报
		// "expected exit token to match current token"。
		if (code === null) {
			effects.exit("astraviaMath");
			return nok(code);
		}
		if (isLineEnding(code)) {
			effects.enter("lineEnding");
			effects.consume(code);
			effects.exit("lineEnding");
			return between;
		}
		effects.enter("astraviaMathData");
		return data(code);
	}
	function data(code: number | null): State {
		if (code === null || isLineEnding(code)) {
			effects.exit("astraviaMathData");
			return between(code);
		}
		if (++count > 16_000) return nok(code);
		effects.consume(code);
		return code === 92 ? afterBackslash : data;
	}
	function afterBackslash(code: number | null): State {
		if (code === closing) {
			effects.consume(code);
			effects.exit("astraviaMathData");
			effects.exit("astraviaMath");
			return ok;
		}
		if (code === 40 || code === 91) return nok(code);
		// A doubled slash is TeX's line break, not a closing delimiter.
		if (code === 92) {
			effects.consume(code);
			return data;
		}
		return data(code);
	}
};

/** Tokenize before Markdown escaping; fenced/inline code and link destinations remain untouched. */
export function remarkMathAliases(this: Processor) {
	const data = this.data();
	data.micromarkExtensions ??= [];
	data.micromarkExtensions.push({ text: { 92: { name: "astraviaMath", tokenize } } });
	const extension: Extension = {
		enter: {
			astraviaMath(token) {
				const raw = this.sliceSerialize(token);
				this.enter(
					{
						type: "inlineMath",
						value: raw.slice(2, -2),
						data: {
							hName: "code",
							hProperties: { className: ["language-math", raw[1] === "[" ? "math-display" : "math-inline"] },
							hChildren: [{ type: "text", value: raw.slice(2, -2) }],
						},
					},
					token,
				);
			},
		},
		exit: {
			astraviaMath(token) {
				this.exit(token);
			},
		},
	};
	data.fromMarkdownExtensions ??= [];
	data.fromMarkdownExtensions.push(extension);
}

import type {} from "remark-parse";
