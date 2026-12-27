export interface StableMarkdownSplit {
	readonly committed: readonly string[];
	readonly tail: string;
}

interface FenceMarker {
	readonly char: "`" | "~";
	readonly len: number;
	readonly markerEnd: number;
	readonly indent: number;
}

function stripLineEnding(line: string): string {
	return line.endsWith("\r") ? line.slice(0, -1) : line;
}

function readFenceMarker(line: string): FenceMarker | null {
	let index = 0;
	while (index < 3 && line[index] === " ") index += 1;
	const char = line[index];
	if (char !== "`" && char !== "~") return null;
	let len = 0;
	while (line[index + len] === char) len += 1;
	if (len < 3) return null;
	return { char, len, indent: index, markerEnd: index + len };
}

function isFenceOpeningLine(line: string): FenceMarker | null {
	const fence = readFenceMarker(line);
	if (!fence) return null;
	// CommonMark：只有反引号围栏的 info string 不能含反引号，波浪线围栏的 info string 可以含 `~`。
	if (fence.char === "`" && line.includes("`", fence.markerEnd)) return null;
	return fence;
}

function isFenceClosingLine(line: string, fenceChar: FenceMarker["char"], fenceLen: number): boolean {
	const fence = readFenceMarker(line);
	if (!fence || fence.char !== fenceChar || fence.len < fenceLen) return false;
	for (let index = fence.markerEnd; index < line.length; index += 1) {
		const char = line[index];
		if (char !== " " && char !== "\t") return false;
	}
	return true;
}

const LIST_MARKER = /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:[ \t]|\r?$)/m;
/** A line that may still turn into a list marker once more characters arrive. */
const PARTIAL_LIST_MARKER = /^(?:[-*+]|\d{1,9}[.)]?)$/;

/**
 * Whether a block means the same thing when parsed on its own.
 * Raw HTML can span blank lines, and anything that looks like a reference
 * (`[id]`, `[id]: url`, `[^note]`) depends on definitions elsewhere in the document.
 */
function isSelfContained(block: string): boolean {
	if (/^\s*<|<(?:!|svg|html)/im.test(block)) return false;
	// `$$` with content on the opening line starts a display formula that may cross blank lines.
	if (/^ {0,3}\${2,}[^$\n]*[^\s$][^$\n]*$/m.test(block)) return false;
	if (!block.includes("[")) return true;
	let rest = block
		.replace(/(`+)(?!`)[\s\S]*?[^`]\1(?!`)/g, "")
		.replace(/\\[[\]]/g, "")
		.replace(/^(\s*(?:[-*+]|\d{1,9}[.)])\s+)\[[ xX]\]/gm, "$1");
	// Peel inline links from the inside out: `[![alt](image)](page)`.
	for (let previous = ""; previous !== rest; ) {
		previous = rest;
		rest = rest.replace(/!?\[[^[\]]*\]\([^()\n]*(?:\([^()\n]*\)[^()\n]*)*\)/g, "");
	}
	return !rest.includes("[");
}

/** Whether the text after a blank line certainly starts a new block instead of continuing `block`. */
function startsNewBlock(text: string, from: number, block: string): boolean {
	let index = from;
	while (index < text.length) {
		const newline = text.indexOf("\n", index);
		const line = stripLineEnding(text.slice(index, newline === -1 ? text.length : newline));
		if (line.trim().length === 0) {
			if (newline === -1) return false;
			index = newline + 1;
			continue;
		}
		// Indented text may continue a list item.
		if (line[0] === " " || line[0] === "\t") return false;
		if (!LIST_MARKER.test(block)) return true;
		return !LIST_MARKER.test(line) && !(newline === -1 && PARTIAL_LIST_MARKER.test(line));
	}
	return false;
}

export interface StableSplitOptions {
	/** Also freeze finished paragraphs, lists and tables at blank lines. Defaults to true. */
	readonly paragraphs?: boolean;
}

/**
 * Split append-only markdown so finished top-level blocks can be frozen.
 *
 * Two boundaries commit: an unindented closed code fence followed by more text,
 * and a blank line after a self-contained block once the next line proves that a
 * new block has started. Indented fences and loose lists stay whole, so list items
 * are not split into two documents (the second list would restart at 1). A block
 * that depends on the rest of the document stays in the tail with everything after
 * it, up to the next closed fence. Because boundaries never move once decided, the
 * committed blocks of a prefix are a prefix of the committed blocks of any
 * append-only extension, so the caller keeps the split after streaming ends
 * instead of re-parsing the whole document (which would remount every node).
 */
export function splitStableMarkdownBlocks(
	text: string,
	{ paragraphs = true }: StableSplitOptions = {},
): StableMarkdownSplit {
	if (text.length === 0) return { committed: [], tail: "" };

	const committed: string[] = [];
	let start = 0;
	let index = 0;
	let inFence = false;
	let fenceChar: FenceMarker["char"] = "`";
	let fenceLen = 0;
	let commitOnClose = false;
	let literalEnd: RegExp | null = null;
	/** The current block depends on later text, so blank lines stop committing. */
	let entangled = false;

	const commitThrough = (end: number): void => {
		if (end <= start || end > text.length) return;
		const block = text.slice(start, end);
		if (block.trim().length === 0) {
			start = end;
			return;
		}
		committed.push(block);
		start = end;
	};

	while (index < text.length) {
		const lineStart = index;
		const newline = text.indexOf("\n", index);
		const lineEnd = newline === -1 ? text.length : newline + 1;
		const line = stripLineEnding(text.slice(lineStart, newline === -1 ? text.length : newline));

		if (inFence) {
			if (isFenceClosingLine(line, fenceChar, fenceLen)) {
				inFence = false;
				if (commitOnClose && lineEnd < text.length) {
					commitThrough(lineEnd);
					entangled = false;
				}
				commitOnClose = false;
			}
			index = lineEnd;
			continue;
		}

		// Do not freeze fence-looking text inside raw documents or display formulas.
		// Track this while scanning so previously committed prefixes remain stable.
		if (literalEnd) {
			if (literalEnd.test(line)) literalEnd = null;
			index = lineEnd;
			continue;
		}
		if (paragraphs && !entangled && line.trim().length === 0) {
			const block = text.slice(start, lineStart);
			if (block.trim().length > 0 && startsNewBlock(text, lineEnd, block)) {
				if (isSelfContained(block)) commitThrough(lineEnd);
				else entangled = true;
			}
			index = lineEnd;
			continue;
		}
		const math = /^ {0,3}(\${2,})\s*$/.exec(line);
		const html = /^ {0,3}<(svg|html|script|style|div|section|article|table|body|head)(?:\s|>)/i.exec(line);
		if (math || html || /^ {0,3}<!doctype\s+html/i.test(line)) {
			literalEnd = math
				? new RegExp(`^ {0,3}\\${"$"}{${math[1].length},}\\s*$`)
				: new RegExp(`</${html?.[1] ?? "html"}\\s*>`, "i");
			if (!math && literalEnd.test(line)) literalEnd = null;
			index = lineEnd;
			continue;
		}
		const opening = isFenceOpeningLine(line);
		if (opening) {
			inFence = true;
			fenceChar = opening.char;
			fenceLen = opening.len;
			commitOnClose = opening.indent === 0;
		}
		index = lineEnd;
	}

	return { committed, tail: text.slice(start) };
}
