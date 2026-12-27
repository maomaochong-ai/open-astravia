import * as Diff from "diff";
import { lineNumberRange, stripLineNumberPrefixes } from "../../shared/numbered-lines.js";
import {
	nonOverlappingOffsets,
	normalizeForFuzzyMatch,
	overlappingCount,
	selectMatchTier,
	type TextSpan,
} from "./fuzzy-match.js";
import { createLineEndingView, dominantLineEnding, viewOffsetToSource, withRegionEndings } from "./line-endings.js";

export { normalizeForFuzzyMatch } from "./fuzzy-match.js";

export function detectLineEnding(content: string): "\r\n" | "\n" {
	const crlfIndex = content.indexOf("\r\n");
	const lfIndex = content.indexOf("\n");
	if (lfIndex === -1 || crlfIndex === -1) return "\n";
	return crlfIndex < lfIndex ? "\r\n" : "\n";
}

export function normalizeToLF(text: string): string {
	return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

export function restoreLineEndings(text: string, ending: "\r\n" | "\n"): string {
	return ending === "\r\n" ? text.replace(/\n/g, "\r\n") : text;
}

export function stripBom(content: string): { readonly bom: string; readonly text: string } {
	return content.startsWith("\uFEFF") ? { bom: "\uFEFF", text: content.slice(1) } : { bom: "", text: content };
}

export function generateDiffString(
	oldContent: string,
	newContent: string,
	contextLines = 4,
): { readonly diff: string; readonly firstChangedLine: number | undefined } {
	const parts = Diff.diffLines(oldContent, newContent);
	const output: string[] = [];
	const oldLines = oldContent.split("\n");
	const newLines = newContent.split("\n");
	const lineNumberWidth = String(Math.max(oldLines.length, newLines.length)).length;
	let oldLineNumber = 1;
	let newLineNumber = 1;
	let lastWasChange = false;
	let firstChangedLine: number | undefined;

	for (let index = 0; index < parts.length; index++) {
		const part = parts[index];
		const raw = part.value.split("\n");
		if (raw.at(-1) === "") raw.pop();

		if (part.added || part.removed) {
			firstChangedLine ??= newLineNumber;
			for (const line of raw) {
				if (part.added) {
					output.push(`+${String(newLineNumber).padStart(lineNumberWidth, " ")} ${line}`);
					newLineNumber++;
				} else {
					output.push(`-${String(oldLineNumber).padStart(lineNumberWidth, " ")} ${line}`);
					oldLineNumber++;
				}
			}
			lastWasChange = true;
			continue;
		}

		const nextPart = parts[index + 1];
		const nextPartIsChange = nextPart !== undefined && (nextPart.added === true || nextPart.removed === true);
		if (!lastWasChange && !nextPartIsChange) {
			oldLineNumber += raw.length;
			newLineNumber += raw.length;
			lastWasChange = false;
			continue;
		}

		let linesToShow = raw;
		let skipStart = 0;
		let skipEnd = 0;
		if (!lastWasChange) {
			skipStart = Math.max(0, raw.length - contextLines);
			linesToShow = raw.slice(skipStart);
		}
		if (!nextPartIsChange && linesToShow.length > contextLines) {
			skipEnd = linesToShow.length - contextLines;
			linesToShow = linesToShow.slice(0, contextLines);
		}
		if (skipStart > 0) {
			output.push(` ${"".padStart(lineNumberWidth, " ")} ...`);
			oldLineNumber += skipStart;
			newLineNumber += skipStart;
		}
		for (const line of linesToShow) {
			output.push(` ${String(oldLineNumber).padStart(lineNumberWidth, " ")} ${line}`);
			oldLineNumber++;
			newLineNumber++;
		}
		if (skipEnd > 0) {
			output.push(` ${"".padStart(lineNumberWidth, " ")} ...`);
			oldLineNumber += skipEnd;
			newLineNumber += skipEnd;
		}
		lastWasChange = false;
	}

	return { diff: output.join("\n"), firstChangedLine };
}

export interface ExactTextEditResult {
	readonly content: string;
	/** Original file in LF view (BOM stripped). */
	readonly baseContent: string;
	/** Written bytes derived into LF view (BOM stripped). */
	readonly newContent: string;
	readonly strippedPrefixCount: number;
	/** How many places were replaced: always 1 unless replaceAll was requested. */
	readonly replacedCount: number;
}

function toLfView(text: string): string {
	return text.replaceAll("\r\n", "\n");
}

function lineOfViewOffset(view: string, offset: number): number {
	let line = 1;
	for (let index = view.indexOf("\n"); index !== -1 && index < offset; index = view.indexOf("\n", index + 1)) line++;
	return line;
}

export function prepareExactTextEdit(
	rawContent: string,
	oldText: string,
	newText: string,
	displayPath: string,
	replaceAll = false,
): ExactTextEditResult {
	if (replaceAll && oldText.length === 0) {
		throw new Error("replaceAll needs a non-empty oldText — an empty string matches everywhere.");
	}
	const { bom, text: source } = stripBom(rawContent);
	const lineEndingView = createLineEndingView(source);
	const view = lineEndingView.view;
	const notFound = (): Error =>
		new Error(
			`Could not find the exact text in ${displayPath}. The old text must match exactly including all whitespace and newlines.`,
		);

	let tier = selectMatchTier(view, toLfView(oldText));
	if (tier === undefined) {
		// A file that genuinely contains a `12:`-prefixed line must still be matchable literally, so
		// the prefix-stripped form is only tried as a fallback.
		const fallback = stripLineNumberPrefixes(oldText, lineNumberRange(1, view.split("\n").length));
		if (fallback.strippedLines.length > 0) tier = selectMatchTier(view, toLfView(fallback.text));
	}
	if (tier === undefined) throw notFound();

	if (!replaceAll) {
		const occurrences = overlappingCount(tier.haystack, tier.needle);
		if (occurrences > 1) {
			throw new Error(
				`Found ${occurrences} occurrences of the text in ${displayPath}. The text must be unique. Please provide more context to make it unique, or pass replaceAll: true if every occurrence should change.`,
			);
		}
	}
	const offsets = nonOverlappingOffsets(tier.haystack, tier.needle);
	const viewSpans: TextSpan[] = [];
	for (const offset of replaceAll ? offsets : offsets.slice(0, 1)) {
		const span = tier.toView({ start: offset, end: offset + tier.needle.length });
		if (span === undefined) throw notFound();
		viewSpans.push(span);
	}

	const first = viewSpans[0];
	const last = viewSpans.at(-1) ?? first;
	const startLine = lineOfViewOffset(view, first.start);
	const endLine = lineOfViewOffset(view, Math.max(last.start, last.end - 1));
	const sanitizedNewText = stripLineNumberPrefixes(newText, lineNumberRange(startLine, endLine));
	const replacement = toLfView(sanitizedNewText.text);

	const fileEnding = dominantLineEnding(source, "\n");
	let written = "";
	let cursor = 0;
	for (const span of viewSpans) {
		const start = viewOffsetToSource(lineEndingView, span.start);
		const end = viewOffsetToSource(lineEndingView, span.end);
		const region = source.slice(start, end);
		written +=
			source.slice(cursor, start) +
			withRegionEndings(region, replacement, dominantLineEnding(region, fileEnding), normalizeForFuzzyMatch);
		cursor = end;
	}
	written += source.slice(cursor);
	if (written === source) {
		throw new Error(
			`No changes made to ${displayPath}. The replacement produced identical content. This might indicate an issue with special characters or the text not existing as expected.`,
		);
	}
	return {
		content: bom + written,
		baseContent: view,
		newContent: toLfView(written),
		strippedPrefixCount: sanitizedNewText.strippedLines.length,
		replacedCount: viewSpans.length,
	};
}
