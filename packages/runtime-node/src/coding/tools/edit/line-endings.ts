/**
 * Line-ending aware views of file text. Edits are matched against the LF view the read tool shows the
 * model, then applied to the original bytes, so CRLF and mixed endings neither block a match nor leak
 * into untouched regions. withRegionEndings/alignLines are adapted from opencode (MIT,
 * packages/core/src/tool/plugin/edit.ts).
 */
const CRLF = "\r\n";

export type LineEnding = "\r\n" | "\n";

export interface LineEndingView {
	/** Original text (BOM already removed). */
	readonly source: string;
	/** `source` with every CRLF replaced by LF. A lone CR stays an ordinary character. */
	readonly view: string;
	/** Sorted view offsets of the LF characters whose CR was removed. */
	readonly removedAt: readonly number[];
}

export function createLineEndingView(source: string): LineEndingView {
	if (!source.includes(CRLF)) return { source, view: source, removedAt: [] };
	const removedAt: number[] = [];
	for (let index = source.indexOf(CRLF); index !== -1; index = source.indexOf(CRLF, index + 2)) {
		removedAt.push(index - removedAt.length);
	}
	return { source, view: source.replaceAll(CRLF, "\n"), removedAt };
}

/** Number of sorted positions strictly before offset. */
function countBefore(positions: readonly number[], offset: number): number {
	let low = 0;
	let high = positions.length;
	while (low < high) {
		const middle = (low + high) >> 1;
		if (positions[middle] < offset) low = middle + 1;
		else high = middle;
	}
	return low;
}

/** Map a view offset (start or exclusive end of a span) to the same boundary in `source`. */
export function viewOffsetToSource(view: LineEndingView, offset: number): number {
	return offset + countBefore(view.removedAt, offset);
}

/** The dominant line ending in text, or fallback when there is none or it is a tie. */
export function dominantLineEnding(text: string, fallback: LineEnding): LineEnding {
	if (!text.includes(CRLF)) return text.includes("\n") ? "\n" : fallback;
	const crlfCount = text.split(CRLF).length - 1;
	const lfCount = text.split("\n").length - 1 - crlfCount;
	if (crlfCount === lfCount) return fallback;
	return crlfCount > lfCount ? CRLF : "\n";
}

function hasBareLf(text: string): boolean {
	for (let index = text.indexOf("\n"); index !== -1; index = text.indexOf("\n", index + 1)) {
		if (index === 0 || text.charCodeAt(index - 1) !== 13) return true;
	}
	return false;
}

/** Above this many LCS cells the alignment falls back to positional endings (memory bound). */
const MAX_ALIGNMENT_CELLS = 4_000_000;

/**
 * Join the LF replacement's lines with endings taken from the matched source region: a kept line
 * reuses its own ending, a line replaced in place reuses the ending of the line it replaces, only
 * lines beyond those take `fallback`.
 */
export function withRegionEndings(
	region: string,
	replacement: string,
	fallback: LineEnding,
	compareKey: (line: string) => string,
): string {
	if (!replacement.includes("\n")) return replacement;
	if (!region.includes("\n")) return fallback === "\n" ? replacement : replacement.replaceAll("\n", CRLF);
	if (fallback === "\n" && !region.includes(CRLF)) return replacement;
	if (fallback === CRLF && !hasBareLf(region)) return replacement.replaceAll("\n", CRLF);
	const before = region.split(/\r?\n/);
	const endings = [...region.matchAll(/\r?\n/g)].map((match) => match[0]);
	const after = replacement.split("\n");
	const source =
		before.length * after.length > MAX_ALIGNMENT_CELLS
			? after.map((_, index) => (index < endings.length ? index : undefined))
			: alignLines(before.map(compareKey), after.map(compareKey));
	return after
		.map((line, index) => {
			if (index === after.length - 1) return line;
			const sourceIndex = source[index];
			return line + ((sourceIndex === undefined ? undefined : endings[sourceIndex]) ?? fallback);
		})
		.join("");
}

function alignLines(before: readonly string[], after: readonly string[]): (number | undefined)[] {
	const width = after.length + 1;
	const table = new Uint32Array((before.length + 1) * width);
	for (let i = before.length - 1; i >= 0; i--) {
		for (let j = after.length - 1; j >= 0; j--) {
			table[i * width + j] =
				before[i] === after[j]
					? table[(i + 1) * width + j + 1] + 1
					: Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
		}
	}
	const result: (number | undefined)[] = [];
	let gapBefore: number[] = [];
	let gapAfter: number[] = [];
	const flush = (): void => {
		gapAfter.forEach((j, k) => {
			result[j] = gapBefore[k];
		});
		gapBefore = [];
		gapAfter = [];
	};
	let i = 0;
	let j = 0;
	while (i < before.length && j < after.length) {
		if (before[i] === after[j]) {
			flush();
			result[j++] = i++;
			continue;
		}
		if (table[(i + 1) * width + j] >= table[i * width + j + 1]) gapBefore.push(i++);
		else gapAfter.push(j++);
	}
	while (i < before.length) gapBefore.push(i++);
	while (j < after.length) gapAfter.push(j++);
	flush();
	return result;
}
