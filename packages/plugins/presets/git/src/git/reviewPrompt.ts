import type { PluginTranslate } from "@astravia-org/plugin-sdk";
import { parseDiff } from "./parseDiff";
import type { ReviewComment, ReviewSide, TurnReview } from "./turnReview";

/** Lines quoted per comment; past this the quote is cut and marked. */
const EXCERPT_MAX_LINES = 12;

/**
 * The text of lines `start..end` on one side of a patch, as the comment author
 * saw them. Additions read the new numbering (added + context lines), deletions
 * the old one (removed + context lines).
 */
export function excerptFromPatch(patch: string, side: ReviewSide, start: number, end: number): string[] {
	const [from, to] = start <= end ? [start, end] : [end, start];
	const out: string[] = [];
	for (const line of parseDiff(patch).lines) {
		if (line.type === "hunk") continue;
		const no = side === "additions" ? line.newNo : line.oldNo;
		if (no === undefined) continue;
		if (side === "additions" && line.type === "del") continue;
		if (side === "deletions" && line.type === "add") continue;
		if (no >= from && no <= to) out.push(line.text);
	}
	return out;
}

function fence(lines: readonly string[]): string {
	const shown = lines.length > EXCERPT_MAX_LINES ? [...lines.slice(0, EXCERPT_MAX_LINES), "…"] : lines;
	// A fence longer than any backtick run inside keeps quoted code from closing it.
	const longest = Math.max(2, ...shown.map((line) => (line.match(/`+/g) ?? []).reduce((m, run) => Math.max(m, run.length), 0)));
	const ticks = "`".repeat(longest + 1);
	return `${ticks}\n${shown.join("\n")}\n${ticks}`;
}

function lineLabel(comment: ReviewComment, t: PluginTranslate): string {
	const range =
		comment.start === comment.end
			? t("review.prompt.line", { line: comment.start })
			: t("review.prompt.lines", { start: Math.min(comment.start, comment.end), end: Math.max(comment.start, comment.end) });
	return comment.side === "deletions" ? `${range} ${t("review.prompt.removed")}` : range;
}

/**
 * The message that hands the user's review back to the agent, or null when
 * there is nothing to say. Comments are grouped in file order so the agent can
 * work through one file at a time; each quotes the lines it is about, since the
 * agent cannot see which lines the user was looking at.
 */
export function buildReviewPrompt(review: TurnReview, t: PluginTranslate): string | null {
	const note = review.note.trim();
	const comments = review.comments.filter((comment) => comment.body.trim().length > 0);
	if (!note && comments.length === 0) return null;

	const order = new Map(review.files.map((file, index) => [file.path, index]));
	const sorted = [...comments].sort(
		(a, b) => (order.get(a.path) ?? 0) - (order.get(b.path) ?? 0) || Math.min(a.start, a.end) - Math.min(b.start, b.end),
	);

	const parts: string[] = [t("review.prompt.intro")];
	if (note) parts.push(note);
	sorted.forEach((comment, index) => {
		const block = [`${index + 1}. \`${comment.path}\` ${lineLabel(comment, t)}`];
		if (comment.excerpt.length > 0) block.push(fence(comment.excerpt));
		block.push(comment.body.trim());
		parts.push(block.join("\n"));
	});
	const reverted = review.files.filter((file) => review.reverted.has(file.path)).map((file) => `\`${file.path}\``);
	if (reverted.length > 0) parts.push(t("review.prompt.reverted", { files: reverted.join(", ") }));
	return parts.join("\n\n");
}
