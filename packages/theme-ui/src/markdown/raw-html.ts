/**
 * Inline HTML for document previews.
 *
 * README-style documents wrap banners, headings and badges in `<p align="center">` /
 * `<img>` blocks. react-markdown drops raw HTML unless `rehype-raw` parses it, so those
 * blocks used to render as nothing at all.
 *
 * This is deliberately narrower than "enable `rehype-raw`": the sanitizer below keeps only
 * static presentational markup, drops every element that executes, embeds or restyles the
 * host, and drops every attribute except an explicit per-tag list. `align` becomes a
 * layout class instead of a legacy attribute, so no raw `class`/`style`/`id`/`on*` value
 * ever reaches the DOM. Callers opt in per surface (see `allowInlineHtml`).
 */

interface RawHtmlNode {
	type: string;
	tagName?: string;
	value?: string;
	properties?: Record<string, unknown>;
	children?: RawHtmlNode[];
}

/** Static markup a document may carry inline. */
const ALLOWED_TAGS = new Set([
	"a",
	"b",
	"blockquote",
	"br",
	"code",
	"dd",
	"del",
	"details",
	"div",
	"dl",
	"dt",
	"em",
	"figcaption",
	"figure",
	"h1",
	"h2",
	"h3",
	"h4",
	"h5",
	"h6",
	"hr",
	"i",
	"img",
	"ins",
	"kbd",
	"li",
	"mark",
	"ol",
	"p",
	"pre",
	"q",
	"s",
	"samp",
	"small",
	"span",
	"strong",
	"sub",
	"summary",
	"sup",
	"table",
	"tbody",
	"td",
	"tfoot",
	"th",
	"thead",
	"tr",
	"u",
	"ul",
	"var",
]);

/** Removed together with their content: they run code, embed documents or restyle the host. */
const DROPPED_TAGS = new Set([
	"audio",
	"base",
	"button",
	"canvas",
	"embed",
	"form",
	"frame",
	"frameset",
	"head",
	"iframe",
	"input",
	"link",
	"math",
	"meta",
	"noscript",
	"object",
	"script",
	"select",
	"style",
	"svg",
	"template",
	"textarea",
	"title",
	"video",
]);

const TAG_ALIASES: Record<string, string> = { center: "div" };

const COMMON_ATTRIBUTES = ["title"];

/** Per-tag attribute allowlist. Anything not listed here is dropped. */
const TAG_ATTRIBUTES: Record<string, readonly string[]> = {
	a: ["href"],
	details: ["open"],
	img: ["src", "alt", "width", "height"],
	li: ["value"],
	ol: ["start", "type", "reversed"],
	table: ["width"],
	td: ["colspan", "rowspan", "width", "height"],
	th: ["colspan", "rowspan", "width", "height"],
};

const ALIGN_CLASSES: Record<string, string> = { center: "text-center", right: "text-right" };

/**
 * rehype plugin: keep whitelisted static markup, unwrap unknown containers, drop the rest.
 * Runs after `rehype-raw`, so the tree already contains real HTML elements.
 */
export function sanitizeInlineHtml() {
	return (tree: RawHtmlNode): void => {
		sanitizeChildren(tree);
	};
}

function sanitizeChildren(parent: RawHtmlNode): void {
	const children = parent.children;
	if (!children) return;
	for (let index = 0; index < children.length; index++) {
		const node = children[index];
		if (!node || node.type !== "element") continue;
		const tagName = normalizeTag(node);
		if (DROPPED_TAGS.has(tagName)) {
			children.splice(index, 1);
			index -= 1;
			continue;
		}
		if (!ALLOWED_TAGS.has(tagName)) {
			// Unknown container: keep the content and lose only the tag.
			const inner = node.children ?? [];
			children.splice(index, 1, ...inner);
			index -= 1;
			continue;
		}
		node.properties = sanitizedProperties(tagName, node.properties);
		sanitizeChildren(node);
	}
}

function normalizeTag(node: RawHtmlNode): string {
	const tagName = (node.tagName ?? "").toLowerCase();
	const alias = TAG_ALIASES[tagName];
	if (!alias) return tagName;
	node.tagName = alias;
	if (tagName === "center") {
		node.properties = { ...node.properties, className: ALIGN_CLASSES.center };
	}
	return alias;
}

function sanitizedProperties(tagName: string, source: Record<string, unknown> | undefined): Record<string, unknown> {
	const allowed = new Set([...COMMON_ATTRIBUTES, ...(TAG_ATTRIBUTES[tagName] ?? [])]);
	const next: Record<string, unknown> = {};
	const className = typeof source?.className === "string" ? source.className : undefined;
	for (const [key, value] of Object.entries(source ?? {})) {
		if (key === "className" || key === "align") continue;
		if (!allowed.has(key)) continue;
		next[key] = value;
	}
	const align = typeof source?.align === "string" ? source.align.trim().toLowerCase() : "";
	const alignClass = ALIGN_CLASSES[align] ?? className;
	if (alignClass) next.className = alignClass;
	return next;
}
