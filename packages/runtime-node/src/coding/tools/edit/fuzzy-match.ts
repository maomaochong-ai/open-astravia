/**
 * Locating oldText in an LF view, exactly or after fuzzy normalization, as spans of that view.
 * Fuzzy normalization only *locates* text: every fold replaces one UTF-16 code unit with one, and the
 * only other change is dropping trailing whitespace per line, so a normalized offset maps back
 * column-for-column. Structure adapted from pi-mono (MIT, Mario Zechner) edit-diff.ts.
 */
export interface TextSpan {
	readonly start: number;
	/** Exclusive. */
	readonly end: number;
}

/** One code unit in, one code unit out: column positions survive the fold. */
function foldFuzzyCharacters(text: string): string {
	return text
		.replace(/[\u2018\u2019\u201A\u201B]/g, "'")
		.replace(/[\u201C\u201D\u201E\u201F]/g, '"')
		.replace(/[\u2010\u2011\u2012\u2013\u2014\u2015\u2212]/g, "-")
		.replace(/[\u00A0\u2002-\u200A\u202F\u205F\u3000]/g, " ");
}

function normalizeLineForFuzzyMatch(line: string): string {
	return foldFuzzyCharacters(line).trimEnd();
}

/** Same output as the baseline normalizeForFuzzyMatch; block mode's compareKey still uses it. */
export function normalizeForFuzzyMatch(text: string): string {
	return text.split("\n").map(normalizeLineForFuzzyMatch).join("\n");
}

/** Non-overlapping start offsets, left to right (what replaceAll replaces). */
export function nonOverlappingOffsets(haystack: string, needle: string): number[] {
	const offsets: number[] = [];
	if (needle.length === 0) return offsets;
	for (let index = haystack.indexOf(needle); index !== -1; index = haystack.indexOf(needle, index + needle.length)) {
		offsets.push(index);
	}
	return offsets;
}

/** Every start offset, overlapping ones included ("aa" occurs twice in "aaa"). */
export function overlappingCount(haystack: string, needle: string): number {
	if (needle.length === 0) return 0;
	let count = 0;
	for (let index = haystack.indexOf(needle); index !== -1; index = haystack.indexOf(needle, index + 1)) count++;
	return count;
}

export interface MatchTier {
	readonly kind: "exact" | "fuzzy";
	/** The text searched (the view, or its normalized form) and the needle searched for in it. */
	readonly haystack: string;
	readonly needle: string;
	/** Map a span of `haystack` to a span of the view; undefined when the fidelity guard fails. */
	readonly toView: (span: TextSpan) => TextSpan | undefined;
}

/** Exact tier when the needle occurs verbatim, else the fuzzy tier, else undefined. */
export function selectMatchTier(view: string, oldText: string): MatchTier | undefined {
	if (oldText.length === 0) return undefined;
	if (view.includes(oldText)) return { kind: "exact", haystack: view, needle: oldText, toView: (span) => span };
	const needle = normalizeForFuzzyMatch(oldText);
	if (needle.length === 0) return undefined;
	const viewLines = view.split("\n");
	const normalizedLines = viewLines.map(normalizeLineForFuzzyMatch);
	const haystack = normalizedLines.join("\n");
	if (!haystack.includes(needle)) return undefined;
	const viewLineStarts: number[] = [];
	const normalizedLineStarts: number[] = [];
	for (let index = 0, viewCursor = 0, normalizedCursor = 0; index < viewLines.length; index++) {
		viewLineStarts.push(viewCursor);
		normalizedLineStarts.push(normalizedCursor);
		viewCursor += viewLines[index].length + 1;
		normalizedCursor += normalizedLines[index].length + 1;
	}
	const lineIndexOf = (offset: number): number => {
		let low = 0;
		let high = normalizedLineStarts.length - 1;
		while (low < high) {
			const middle = (low + high + 1) >> 1;
			if (normalizedLineStarts[middle] <= offset) low = middle;
			else high = middle - 1;
		}
		return low;
	};
	const toViewOffset = (offset: number, kind: "start" | "end"): number => {
		const line = lineIndexOf(offset);
		const column = offset - normalizedLineStarts[line];
		// A span starting on the separator begins at the view's newline (after the trailing
		// whitespace); a span ending at a trimmed line end stops before it. Either way, trailing
		// whitespace the model did not quote stays outside the span.
		if (column === normalizedLines[line].length && kind === "start" && line < viewLines.length - 1) {
			return viewLineStarts[line] + viewLines[line].length;
		}
		return viewLineStarts[line] + column;
	};
	return {
		kind: "fuzzy",
		haystack,
		needle,
		toView: (span) => {
			const mapped = { start: toViewOffset(span.start, "start"), end: toViewOffset(span.end, "end") };
			// Fidelity guard (pi-mono): the mapped original must normalize back to exactly the needle;
			// otherwise fail closed instead of touching bytes nobody quoted.
			return normalizeForFuzzyMatch(view.slice(mapped.start, mapped.end)) === needle ? mapped : undefined;
		},
	};
}
