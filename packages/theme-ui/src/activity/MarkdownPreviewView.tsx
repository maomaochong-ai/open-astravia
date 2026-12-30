import { chatUrlTransform, resolveMarkdownLinkTarget } from "../markdown/markdown-link";
import { cn } from "@astravia-org/ui";
import { MarkdownHostProvider } from "../markdown/host";
import type { MarkdownHost } from "../markdown/host";
import { MarkdownImage } from "../markdown/MarkdownImage";
import type { MarkdownImageLayout } from "../markdown/MarkdownImage";
import { Fragment, memo, useEffect, useMemo, useState, type JSX, type MouseEvent } from "react";
import ReactMarkdown from "react-markdown";
import type { Components, Options as ReactMarkdownOptions } from "react-markdown";
import remarkGfm from "remark-gfm";
import {
	MarkdownTable,
	MarkdownTableBody,
	MarkdownTableCell,
	MarkdownTableHead,
	MarkdownTableHeaderCell,
	MarkdownTableRow,
} from "../shared/MarkdownTable";
import { useMarkdownDefinition } from "../markdown/definition";
import { BuiltinCodeBlock, Formula } from "../markdown/builtin-renderers";
import { splitMarkdownForProgressiveRender } from "../markdown/progressive-chunks";
import { createRichRemarkPlugins, richRemarkPlugins } from "../markdown/rich-syntax";
import rehypeRaw from "rehype-raw";
import { sanitizeInlineHtml } from "../markdown/raw-html";
import { SvgPreview } from "../markdown/SvgPreview";
import { WebsiteIcon } from "../markdown/WebsiteIcon";
import { defaultRichContentLabels } from "../markdown/rich-labels";
import type { MarkdownLabels } from "../markdown/rich-labels";
import type { HastElement } from "../markdown/nodes";

export interface MarkdownPreviewViewProps {
	host?: MarkdownHost;
	content: string;
	theme: "light" | "dark";
	/** Host opens http(s)/mailto/tel links (e.g. via shell.openExternal). */
	onOpenExternal: (href: string) => void;
	/**
	 * Host opens a local file referenced by the document (relative links, `file://`, absolute paths).
	 *
	 * A preview is a rendered document, not a page: letting a relative `./other.md` reach the
	 * anchor's default navigation unloads the whole renderer and leaves a blank window. Hosts that
	 * pass this callback make those links open in place; without it they stay inert.
	 */
	onOpenLocalFile?: (path: string) => void;
	labels?: MarkdownLabels;
	className?: string;
	/**
	 * Render inline HTML (`<p align="center">`, `<img>`, `<b>`, …) instead of dropping it.
	 *
	 * Off by default: text that arrives from a model or a marketplace listing is untrusted
	 * and stays text-only. A preview of a document on disk opts in, because a README that
	 * wraps its banner in `<p align="center">` is normal markup the author wrote themselves.
	 * Everything passed through is filtered by `sanitizeInlineHtml` first.
	 */
	allowInlineHtml?: boolean;
	/**
	 * How images are sized.
	 *
	 * `inline` (default) caps an image at 384 px so one screenshot cannot take over a chat
	 * message. `document` lets a figure fill the text column, and a row of figures inside one
	 * paragraph share it; badges and icons keep their natural size. A file preview uses
	 * `document`, which is why a README banner no longer floats in the middle of the pane.
	 */
	imageLayout?: MarkdownImageLayout;
}

const LINK_CLASS = "text-primary underline decoration-primary/30 hover:decoration-primary";
/** A link that is just an image keeps its image's own shape: no underline, no colour. */
const IMAGE_LINK_CLASS = "inline-flex align-middle";

/** Mirrors the chat transcript's local-file badge, so a reference looks the same in both places. */
const FILE_LINK_CLASS =
	"inline-flex max-w-full items-center gap-1 rounded-md border border-primary/25 bg-primary/10 px-1.5 py-px align-middle text-[13px] font-medium text-primary no-underline transition-colors hover:bg-primary/20";

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

type FrontmatterEntry = { key: string; value: string; depth: number };

function parseFrontmatter(raw: string): { entries: FrontmatterEntry[]; body: string } | null {
	const match = raw.match(FRONTMATTER_RE);
	if (!match) return null;
	const block = match[1] ?? "";
	const entries: FrontmatterEntry[] = [];
	for (const line of block.split(/\r?\n/)) {
		if (!line.trim()) continue;
		const indent = line.match(/^\s*/)?.[0].length ?? 0;
		const depth = Math.floor(indent / 2);
		const rest = line.slice(indent);
		const colon = rest.indexOf(":");
		if (colon === -1) {
			entries.push({ key: "", value: rest.trim(), depth });
			continue;
		}
		const key = rest.slice(0, colon).trim();
		const value = rest
			.slice(colon + 1)
			.trim()
			.replace(/^["']|["']$/g, "");
		entries.push({ key, value, depth });
	}
	return { entries, body: raw.slice(match[0].length) };
}

function Frontmatter({ entries }: { entries: FrontmatterEntry[] }): JSX.Element {
	return (
		<div className="mb-4 overflow-hidden rounded-lg border border-border bg-foreground/[0.03]">
			<div className="border-b border-border/60 px-3 py-1.5 text-[10px] font-medium uppercase tracking-wider text-muted-foreground/70">
				Frontmatter
			</div>
			<div className="px-3 py-2">
				<dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12px] leading-[1.6]">
					{entries.map((entry, i) => (
						<div key={i} className="contents">
							<dt className="font-medium text-muted-foreground" style={{ paddingLeft: `${entry.depth * 12}px` }}>
								{entry.key || "-"}
							</dt>
							<dd className="break-words text-foreground">
								{entry.value || <span className="text-muted-foreground/40">—</span>}
							</dd>
						</div>
					))}
				</dl>
			</div>
		</div>
	);
}

const EXTERNAL_LINK_PROTOCOLS = new Set(["http:", "https:", "mailto:", "tel:"]);
/** The part of a hast node the media-row check reads; react-markdown passes the full `Element`. */
interface MediaNode {
	type: string;
	tagName?: string;
	value?: string;
	children?: MediaNode[];
}
const MARKDOWN_REMARK_PLUGINS = [remarkGfm, ...richRemarkPlugins];
/** Same pipeline, but ordinary inline elements stay markup for the sanitizer instead of becoming source blocks. */
const INLINE_HTML_REMARK_PLUGINS = [remarkGfm, ...createRichRemarkPlugins({ inlineHtml: true })];
const DEFAULT_LABELS: MarkdownLabels = { copy: "Copy code", copied: "Copied" };

function isExternalLink(href: string | undefined): href is string {
	if (!href) return false;
	try {
		return EXTERNAL_LINK_PROTOCOLS.has(new URL(href).protocol);
	} catch {
		return false;
	}
}

/**
 * A paragraph whose content is nothing but images (optionally each wrapped in a link).
 *
 * Those paragraphs become one flex row, so two screenshots side by side each take half the
 * text column instead of keeping their natural size in the middle of a wide pane. A badge
 * line matches the same shape: its images stay at natural size because they are small, but
 * the line itself still centres like the author asked.
 */
function isMediaRow(node: unknown): boolean {
	const children = (node as { children?: MediaNode[] } | undefined)?.children;
	if (!children || children.length === 0) return false;
	const meaningful = children.filter((child) => child.type !== "text" || (child.value ?? "").trim() !== "");
	if (meaningful.length === 0) return false;
	return meaningful.every((child) => {
		if (child.type !== "element") return false;
		const tag = (child.tagName ?? "").toLowerCase();
		if (tag === "img") return true;
		if (tag !== "a") return false;
		return (child.children ?? []).some(
			(nested) => nested.type === "element" && (nested.tagName ?? "").toLowerCase() === "img",
		);
	});
}

/** A link whose whole content is one image: a badge, a logo, a linked banner. */
function isImageLink(node: unknown): boolean {
	const children = (node as { children?: MediaNode[] } | undefined)?.children ?? [];
	const meaningful = children.filter((child) => child.type !== "text" || (child.value ?? "").trim() !== "");
	return (
		meaningful.length > 0 &&
		meaningful.every((child) => child.type === "element" && (child.tagName ?? "").toLowerCase() === "img")
	);
}

/** `align="center"` arrives as `text-center` from the sanitizer; carry it onto the row. */
function justifyFor(className: string | undefined): string | undefined {
	if (/\btext-right\b/.test(className ?? "")) return "justify-end";
	if (/\btext-center\b/.test(className ?? "")) return "justify-center";
	return undefined;
}

export const MarkdownPreviewView = memo(function MarkdownPreviewView({
	content,
	theme,
	onOpenExternal,
	labels = DEFAULT_LABELS,
	host,
	onOpenLocalFile,
	className,
	allowInlineHtml = false,
	imageLayout = "inline",
}: MarkdownPreviewViewProps): JSX.Element {
	const definition = useMarkdownDefinition();
	const parsed = parseFrontmatter(content);
	const body = parsed?.body ?? content;

	const components = useMemo<Components>(() => {
		const handleLinkClick = (event: MouseEvent<HTMLAnchorElement>, href: string | undefined) => {
			if (!isExternalLink(href)) return;
			event.preventDefault();
			onOpenExternal(href);
		};

		return {
			h1: ({ children, className }) => (
				<h1 className={cn("mb-3 mt-4 text-[18px] font-bold leading-tight text-foreground", className)}>
					{children}
				</h1>
			),
			h2: ({ children, className }) => (
				<h2 className={cn("mb-2 mt-3.5 text-[16px] font-bold leading-tight text-foreground", className)}>
					{children}
				</h2>
			),
			h3: ({ children, className }) => (
				<h3 className={cn("mb-2 mt-3 text-[14px] font-semibold leading-tight text-foreground", className)}>
					{children}
				</h3>
			),
			h4: ({ children, className }) => (
				<h4 className={cn("mb-1.5 mt-2.5 text-[13px] font-semibold text-foreground", className)}>{children}</h4>
			),
			h5: ({ children, className }) => (
				<h5 className={cn("mb-1.5 mt-2 text-[12px] font-semibold text-foreground", className)}>{children}</h5>
			),
			h6: ({ children, className }) => (
				<h6 className={cn("mb-1.5 mt-2 text-[12px] font-semibold text-muted-foreground", className)}>{children}</h6>
			),
			p: ({ children, className, node }) => {
				const mediaRow = imageLayout === "document" && isMediaRow(node);
				return (
					<p
						className={cn(
							"my-1.5 text-[13px] leading-[1.6] text-foreground",
								mediaRow && "flex flex-wrap items-center gap-3",
							mediaRow && justifyFor(className),
							className,
						)}
						{...(mediaRow ? { "data-md-media-row": "" } : {})}
					>
						{children}
					</p>
				);
			},
			div: ({ children, className }) => <div className={className}>{children}</div>,
			figcaption: ({ children, className }) => (
				<figcaption className={cn("mt-1 text-[12px] text-muted-foreground", className)}>{children}</figcaption>
			),
			ul: ({ children }) => (
				<ul className="md-bullet-list my-1.5 text-[13px] leading-[1.6] text-foreground">{children}</ul>
			),
			ol: ({ children }) => (
				<ol className="my-1.5 ml-4 list-decimal space-y-0.5 text-[13px] leading-[1.6] text-foreground marker:text-primary">
					{children}
				</ol>
			),
			li: ({ children }) => <li>{children}</li>,
			img: ({ src, alt, title }) => (
				<MarkdownImage src={src} alt={alt} title={title} labels={labels} layout={imageLayout} />
			),
			code: ({ className, children }) => {
				const raw = String(children);
				if (className?.includes("math-inline") || className?.includes("math-display")) {
					return <Formula source={raw.replace(/\n$/, "")} display={className.includes("math-display")} labels={labels} />;
				}
				const isBlock = (className?.startsWith("language-") ?? false) || raw.includes("\n");
				if (isBlock) {
					const lang = className?.replace("language-", "") ?? "";
					const code = raw.replace(/\n$/, "");
					const CodeBlock = definition.codeBlock ?? BuiltinCodeBlock;
					return (
						<CodeBlock lang={lang} code={code} theme={theme} labels={labels} />
					);
				}
				return (
					<code
						data-md-inline-code=""
						className="rounded bg-foreground/[0.08] px-1 py-0.5 text-[12px] text-foreground"
					>
						{children}
					</code>
				);
			},
			pre: ({ children }) => <>{children}</>,
			blockquote: ({ children }) => (
				<blockquote className="my-2 border-l-2 border-primary/10 pl-3 text-[13px] italic text-muted-foreground">
					{children}
				</blockquote>
			),
			table: ({ children }) => <MarkdownTable fontSizeClass="text-[12px]">{children}</MarkdownTable>,
			thead: ({ children }) => <MarkdownTableHead>{children}</MarkdownTableHead>,
			tbody: ({ children }) => <MarkdownTableBody>{children}</MarkdownTableBody>,
			tr: ({ children }) => <MarkdownTableRow>{children}</MarkdownTableRow>,
			th: ({ children, style }) => <MarkdownTableHeaderCell style={style}>{children}</MarkdownTableHeaderCell>,
			td: ({ children, style }) => <MarkdownTableCell style={style}>{children}</MarkdownTableCell>,
			hr: () => <hr className="my-3 border-border" />,
			a: ({ href, children, node }) => {
				const target = resolveMarkdownLinkTarget(href);
				// A badge link is furniture on the line, not a sentence: no leading icon, no
				// underline, and the image inside it stays inline with its siblings.
				const imageLink = isImageLink(node);
				if (target.kind === "file") {
					return (
						<button
							type="button"
							title={target.path}
							className={imageLink ? IMAGE_LINK_CLASS : FILE_LINK_CLASS}
							onClick={() => onOpenLocalFile?.(target.path)}
						>
							{children}
						</button>
					);
				}
				if (target.kind === "external") {
					return (
						<a
							href={target.url}
							className={imageLink ? IMAGE_LINK_CLASS : LINK_CLASS}
							target="_blank"
							rel="noopener noreferrer"
							onClick={(event) => handleLinkClick(event, target.url)}
						>
							{!imageLink && /^https?:\/\//i.test(target.url) && (
								<>
									<WebsiteIcon href={target.url} />{" "}
								</>
							)}
							{children}
						</a>
					);
				}
				if (target.kind === "anchor") {
					return (
						<a href={target.href} className={imageLink ? IMAGE_LINK_CLASS : LINK_CLASS}>
							{children}
						</a>
					);
				}
				return <span>{children}</span>;
			},
			strong: ({ children }) => <strong className="font-semibold text-foreground">{children}</strong>,
			em: ({ children }) => <em className="italic">{children}</em>,
			"astravia-svg": ({ node }: { node?: HastElement }) => {
				const source = node?.properties?.source;
				const rich = labels.rich ?? defaultRichContentLabels;
				return typeof source === "string" ? <SvgPreview source={source} label={rich.svg} failed={rich.failed} /> : null;
			},
			...definition.components,
			...definition.elements,
		};
	}, [theme, onOpenExternal, onOpenLocalFile, definition, labels, imageLayout]);

	const remarkPlugins = useMemo(
		() => [
			...(allowInlineHtml ? INLINE_HTML_REMARK_PLUGINS : MARKDOWN_REMARK_PLUGINS),
			...(definition.remarkPlugins ?? []),
		],
		[allowInlineHtml, definition.remarkPlugins],
	);
	const rehypePlugins = useMemo(
		() => [
			...(allowInlineHtml ? [rehypeRaw, sanitizeInlineHtml] : []),
			...(definition.rehypePlugins ?? []),
		],
		[allowInlineHtml, definition.rehypePlugins],
	);
	const chunks = useMemo(() => splitMarkdownForProgressiveRender(body), [body]);
	const mountedChunks = useProgressiveChunkCount(chunks.length);
	const progressive = chunks.length > 1;

	return (
		<MarkdownHostProvider host={host}><div className={cn("markdown-body break-words p-4", className)}>
			{parsed && parsed.entries.length > 0 && <Frontmatter entries={parsed.entries} />}
			{chunks.slice(0, mountedChunks).map((chunk, index) => {
				const rendered = (
					<MarkdownChunk
						markdown={chunk}
						remarkPlugins={remarkPlugins}
						rehypePlugins={rehypePlugins}
						components={components}
					/>
				);
				return progressive ? (
					// Off-screen sections skip layout and paint; "auto" remembers each measured height.
					<div key={index} style={PROGRESSIVE_CHUNK_STYLE}>
						{rendered}
					</div>
				) : (
					<Fragment key={index}>{rendered}</Fragment>
				);
			})}
		</div></MarkdownHostProvider>
	);
});

const PROGRESSIVE_CHUNK_STYLE = { contentVisibility: "auto", containIntrinsicSize: "auto 800px" } as const;
/** Sections rendered in the first frame; enough to fill the pane. */
const INITIAL_CHUNKS = 2;

const MarkdownChunk = memo(function MarkdownChunk({
	markdown,
	remarkPlugins,
	rehypePlugins,
	components,
}: {
	markdown: string;
	remarkPlugins: ReactMarkdownOptions["remarkPlugins"];
	rehypePlugins: ReactMarkdownOptions["rehypePlugins"];
	components: Components;
}): JSX.Element {
	return (
		<ReactMarkdown
			urlTransform={chatUrlTransform}
			remarkPlugins={remarkPlugins}
			rehypePlugins={rehypePlugins}
			components={components}
		>
			{markdown}
		</ReactMarkdown>
	);
});

/**
 * Parsing and rendering a large document in one task blocks the window for seconds. The
 * first sections render at once and the rest are added one per idle period, so the preview
 * appears immediately and input stays responsive while it fills in.
 */
function useProgressiveChunkCount(total: number): number {
	const [count, setCount] = useState(() => Math.min(total, INITIAL_CHUNKS));
	useEffect(() => {
		if (count >= total) return;
		const handle = scheduleIdle(() => setCount((current) => Math.min(total, current + 1)));
		return () => cancelIdle(handle);
	}, [count, total]);
	return Math.min(count, total);
}

function scheduleIdle(callback: () => void): number {
	if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
		return window.requestIdleCallback(callback, { timeout: 200 });
	}
	return setTimeout(callback, 16) as unknown as number;
}

function cancelIdle(handle: number): void {
	if (typeof window !== "undefined" && typeof window.cancelIdleCallback === "function") {
		window.cancelIdleCallback(handle);
		return;
	}
	clearTimeout(handle);
}
