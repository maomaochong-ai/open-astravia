import type { ImageContent, TextContent } from "@astravia/ai";
import type { CodemodeResult } from "@earendil-works/pi-codemode";
import { estimateTextTokens } from "../../compaction/token-policy.js";

/** Model-facing text beyond this is cut; the script is told to filter inside instead. */
export const CODEMODE_MAX_RESULT_CHARS = 100_000;

const EMPTY_RESULT_TEXT = "Script finished without output. Use text(), console.log() or return to send something back.";

export interface RenderedCodemodeResult {
	readonly content: (TextContent | ImageContent)[];
	readonly isError: boolean;
}

/** Only what the script chose to emit reaches the model: text, console lines, the return value, images. */
export interface RenderCodemodeResultOptions {
	/** Token budget from a `// @options:` line; output beyond it is cut with a note. */
	readonly maxOutputTokens?: number;
}

export function renderCodemodeResult(
	result: CodemodeResult,
	options: RenderCodemodeResultOptions = {},
): RenderedCodemodeResult {
	const lines: string[] = [];
	const consoleLines: string[] = [];
	const images: ImageContent[] = [];
	for (const item of result.output) {
		if (item.type === "image") images.push({ type: "image", data: item.data, mimeType: item.mimeType });
		else if (item.console) consoleLines.push(item.text);
		else lines.push(item.text);
	}
	if (consoleLines.length > 0) lines.push(`<console_output>\n${consoleLines.join("\n")}\n</console_output>`);
	if (result.ok) {
		const value = renderReturnValue(result.value);
		if (value !== undefined) lines.push(value);
	} else {
		lines.push(`Script error: ${result.error.stack ?? result.error.message}`);
	}
	if (lines.length === 0 && images.length === 0) lines.push(EMPTY_RESULT_TEXT);
	const content: (TextContent | ImageContent)[] = [];
	if (lines.length > 0) {
		content.push({ type: "text", text: truncate(lines.join("\n"), options.maxOutputTokens) });
	}
	content.push(...images);
	return { content, isError: !result.ok };
}

function renderReturnValue(value: unknown): string | undefined {
	if (value === undefined) return undefined;
	if (typeof value === "string") return value;
	return JSON.stringify(value, null, 2);
}

function truncate(text: string, maxOutputTokens?: number): string {
	let bounded = text;
	if (bounded.length > CODEMODE_MAX_RESULT_CHARS) {
		const omitted = bounded.length - CODEMODE_MAX_RESULT_CHARS;
		bounded = `${bounded.slice(0, CODEMODE_MAX_RESULT_CHARS)}\n[output truncated, ${omitted} more characters. Filter or summarize inside the script.]`;
	}
	if (maxOutputTokens === undefined || estimateTextTokens(bounded) <= maxOutputTokens) return bounded;
	// Caller asked for a tighter token budget: keep the longest prefix that fits and say what was left out.
	let low = 0;
	let high = bounded.length;
	while (low < high) {
		const middle = Math.ceil((low + high) / 2);
		if (estimateTextTokens(bounded.slice(0, middle)) <= maxOutputTokens) low = middle;
		else high = middle - 1;
	}
	let end = low;
	if (end > 0 && /[\uD800-\uDBFF]/.test(bounded.charAt(end - 1))) end -= 1;
	const omitted = bounded.length - end;
	return `${bounded.slice(0, end)}\n[output truncated to max_output_tokens=${maxOutputTokens}, ${omitted} more characters. Filter or summarize inside the script.]`;
}
