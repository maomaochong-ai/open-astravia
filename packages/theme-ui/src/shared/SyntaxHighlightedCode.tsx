import { useEffect, useMemo, useRef, useState } from "react";
import type { JSX } from "react";
import { highlightCodeToHtml } from "./shiki-highlighter";

export interface SyntaxHighlightedCodeProps {
	code: string;
	lang: string;
	theme: "light" | "dark";
	/** 字号跟随所在正文的排版尺度；不传时用 12px 的紧凑默认值。 */
	fontSizeClass?: string;
	/**
	 * 流式尾块里的代码仍可能在涨。为 true 时只渲染等宽纯文本，不跑 Shiki。
	 * 围栏稳定或尾块结束后由调用方关掉。
	 */
	live?: boolean;
}

/**
 * 高亮结果缓存。消息列表跑在虚拟列表上，条目滚出视窗会被卸载、滚回来重新挂载；
 * 没有缓存时每次重挂都要重跑一遍 shiki，并且先渲染纯文本、拿到 HTML 再换——
 * 高度变两次，虚拟列表跟着重测量两次，表现为往回滚时卡顿加跳动。
 * 命中缓存时首帧就是高亮结果，只有一次布局。
 */
const HTML_CACHE = new Map<string, string>();
const MAX_CACHE_ENTRIES = 128;
const MAX_CACHE_UNITS = 4_000_000;
const MAX_ENTRY_UNITS = 256_000;
const IDLE_TRIM_DELAY_MS = 120_000;
const IDLE_TRIM_MAX_ENTRIES = 16;
const IDLE_TRIM_MAX_UNITS = 512_000;
let cacheUnits = 0;
let idleTrimTimer: ReturnType<typeof setTimeout> | null = null;
const VIEWPORT_ROOT_MARGIN = "400px 0px";

function trimCacheTo(maxEntries: number, maxUnits: number): void {
	while (HTML_CACHE.size > maxEntries || cacheUnits > maxUnits) {
		const oldest = HTML_CACHE.keys().next().value;
		if (oldest === undefined) return;
		cacheUnits -= oldest.length + (HTML_CACHE.get(oldest)?.length ?? 0);
		HTML_CACHE.delete(oldest);
	}
}

function scheduleIdleTrim(): void {
	if (idleTrimTimer !== null) clearTimeout(idleTrimTimer);
	if (HTML_CACHE.size <= IDLE_TRIM_MAX_ENTRIES && cacheUnits <= IDLE_TRIM_MAX_UNITS) {
		idleTrimTimer = null;
		return;
	}
	idleTrimTimer = setTimeout(() => {
		idleTrimTimer = null;
		trimCacheTo(IDLE_TRIM_MAX_ENTRIES, IDLE_TRIM_MAX_UNITS);
	}, IDLE_TRIM_DELAY_MS);
	(idleTrimTimer as unknown as { unref?: () => void }).unref?.();
}

export function clearHighlightHtmlCache(): void {
	if (idleTrimTimer !== null) {
		clearTimeout(idleTrimTimer);
		idleTrimTimer = null;
	}
	HTML_CACHE.clear();
	cacheUnits = 0;
}

function putCache(key: string, html: string): void {
	const previous = HTML_CACHE.get(key);
	if (previous !== undefined) {
		cacheUnits -= key.length + previous.length;
		HTML_CACHE.delete(key);
	}
	trimCacheTo(MAX_CACHE_ENTRIES - 1, Math.max(0, MAX_CACHE_UNITS - key.length - html.length));
	HTML_CACHE.set(key, html);
	cacheUnits += key.length + html.length;
	scheduleIdleTrim();
}

/** Limit grammar work and generated spans; the full source remains readable/copyable. */
function withinHighlightBudget(code: string, lang: string): boolean {
	if (code.length > 30000 || lang.length > 128) return false;
	let lineLength = 0;
	let lines = 1;
	for (const char of code) {
		if (char === "\n") { lineLength = 0; lines++; }
		else lineLength++;
		if (lineLength > 2000 || lines > 1000) return false;
	}
	return true;
}

/**
 * 用双 32 位哈希 + 长度作为缓存键，避免把最高 30K 字符的原始代码正文整份复制进 Map key，
 * 减少约一半字符串内存占用。
 */
function hashCodeContent(code: string): string {
	let h1 = 0x811c9dc5;
	let h2 = 0x9e3779b1;
	for (let i = 0; i < code.length; i++) {
		const ch = code.charCodeAt(i);
		h1 = Math.imul(h1 ^ ch, 0x01000193);
		h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b);
	}
	h1 ^= h1 >>> 16;
	h2 ^= h2 >>> 13;
	return `${code.length.toString(36)}:${(h1 >>> 0).toString(36)}:${(h2 >>> 0).toString(36)}`;
}

function cacheKeyFor(theme: string, language: string, code: string): string {
	return `${theme}\0${language}\0${hashCodeContent(code)}`;
}

export interface HighlightPreparation {
	readonly eligible: boolean;
	readonly cacheKey: string;
}

const NOT_ELIGIBLE: HighlightPreparation = { eligible: false, cacheKey: "" };

/**
 * 决定一次渲染是否需要高亮缓存。
 *
 * `live` 流式尾块只渲染等宽纯文本，永远不会调用 Shiki；若此时仍扫描全文计算预算与内容哈希，
 * 每个流式 token 都要遍历整段代码（O(长度)），长代码块流式输出时是持续的渲染进程 CPU 开销。
 * 因此 live 直接短路，等流式结束（live 变 false）再一次性计算预算与缓存键。
 */
export function prepareHighlight(
	code: string,
	language: string,
	theme: "light" | "dark",
	live: boolean,
): HighlightPreparation {
	if (live) return NOT_ELIGIBLE;
	if (!withinHighlightBudget(code, language)) return NOT_ELIGIBLE;
	return { eligible: true, cacheKey: cacheKeyFor(theme, language, code) };
}

function PlainCode({ code, fontSizeClass }: { code: string; fontSizeClass: string }): JSX.Element {
	return (
		// 内边距对齐表格单元格：左侧宽一档，正文与表头同一光学边线。
		<pre className="overflow-x-auto py-3 pr-4 pl-5">
			<code className={`${fontSizeClass} leading-[1.6] text-foreground`}>{code}</code>
		</pre>
	);
}

/**
 * Shiki-highlighted code block. Plain text while loading, offscreen, live, or on error.
 */
export function SyntaxHighlightedCode({
	code,
	lang,
	theme,
	fontSizeClass = "text-[12px]",
	live = false,
}: SyntaxHighlightedCodeProps): JSX.Element {
	const language = lang || "text";
	const { eligible, cacheKey } = useMemo(
		() => prepareHighlight(code, language, theme, live),
		[code, language, live, theme],
	);
	const html = HTML_CACHE.get(cacheKey) ?? null;
	const hostRef = useRef<HTMLDivElement>(null);
	const [inView, setInView] = useState(html !== null);
	const [, forceRender] = useState(0);

	useEffect(() => {
		if (!eligible || live) return;
		if (HTML_CACHE.has(cacheKey)) {
			setInView(true);
			return;
		}
		const node = hostRef.current;
		if (!node || typeof IntersectionObserver !== "function") {
			setInView(true);
			return;
		}
		let visible = false;
		const observer = new IntersectionObserver(
			(entries) => {
				if (!entries.some((entry) => entry.isIntersecting)) return;
				visible = true;
				setInView(true);
				observer.disconnect();
			},
			{ rootMargin: VIEWPORT_ROOT_MARGIN },
		);
		observer.observe(node);
		return () => {
			observer.disconnect();
			if (!visible) setInView(false);
		};
	}, [cacheKey, eligible, live]);

	useEffect(() => {
		if (live || !eligible || !inView || HTML_CACHE.has(cacheKey)) return;
		let cancelled = false;
		highlightCodeToHtml(code, language, theme)
			.then((result) => {
				putCache(cacheKey, result.length <= MAX_ENTRY_UNITS ? result : "");
				if (!cancelled) forceRender((tick) => tick + 1);
			})
			.catch(() => {
				putCache(cacheKey, "");
				if (!cancelled) forceRender((tick) => tick + 1);
			});
		return () => {
			cancelled = true;
		};
	}, [cacheKey, code, eligible, inView, language, live, theme]);

	const showPlain = live || !eligible || html === null || html === "";
	return (
		<div ref={hostRef}>
			{showPlain ? (
				<PlainCode code={code} fontSizeClass={fontSizeClass} />
			) : (
				<div
					className={`overflow-x-auto ${fontSizeClass} leading-[1.6] [&_pre]:!bg-transparent [&_pre]:!py-3 [&_pre]:!pr-4 [&_pre]:!pl-5 [&_code]:!bg-transparent`}
					// biome-ignore lint/security/noDangerouslySetInnerHtml: shiki generates safe HTML
					dangerouslySetInnerHTML={{ __html: html }}
				/>
			)}
		</div>
	);
}
