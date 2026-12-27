/**
 * `@skill:name` / `@skill:"quoted name"` at the start of a word, as the desktop input writes it
 * (apps/desktop/src/renderer/shared/lib/input-tokens/parse.ts). Full-width punctuation ends a bare name.
 */
const INLINE_SKILL_REFERENCE = /(?<=^|\s)@skill:(?:"([^"]+)"|([^\s"。，、；：！？（）【】「」『』]+))/g;

/** Names of the skills a message references inline, each once, in the order written. */
export function parseInlineSkillReferences(text: string): string[] {
	const names = [...text.matchAll(INLINE_SKILL_REFERENCE)].map((match) => (match[1] ?? match[2] ?? "").trim());
	return [...new Set(names.filter((name) => name.length > 0))];
}
