import { MarkdownHostProvider } from "./host";
import type { MarkdownHost } from "./host";
import { MarkdownImage } from "./MarkdownImage";
import { PreviewErrorBoundary } from "../file-preview/PreviewErrorBoundary";
import { createContext, memo, useContext, useMemo, useRef, useState } from "react";
import type { JSX } from "react";
import ReactMarkdown from "react-markdown";
import type { Components, Options } from "react-markdown";
import remarkGfm from "remark-gfm";
import { BuiltinCodeBlock, Formula } from "./builtin-renderers";
import { richRemarkPlugins } from "./rich-syntax";
import { SvgPreview } from "./SvgPreview";
import { defaultRichContentLabels } from "./rich-labels";
import type { MarkdownLabels } from "./rich-labels";
export type { MarkdownLabels } from "./rich-labels";
import {
	MarkdownTable,
	MarkdownTableBody,
	MarkdownTableCell,
	MarkdownTableHead,
	MarkdownTableHeaderCell,
	MarkdownTableRow,
} from "../shared/MarkdownTable";
import { getStreamingMotion, isStreamingMotionForced } from "../shared/streaming-motion";
import { SkillTypeIcon } from "../skills/skill-icon";
import { FileLinkBadge } from "./FileLinkBadge";
import { type OpenUrlHandler, UrlLinkBadge } from "./UrlLinkBadge";
import { InlineTokenChip } from "./InlineTokenChip";
import { WebsiteIcon } from "./WebsiteIcon";
import { useRenderSnapshot } from "./use-render-snapshot";
import { chatUrlTransform, classifyMarkdownLink, normalizeLocalFileLinksInMarkdown } from "./markdown-link";
import { resolveStreamRenderInterval, shouldRevealStreamingTail, useStreamingDisplayText } from "./streaming";
import {
	rehypeStreamingFade,
	STREAMING_FADE_TAG,
	StreamingFadeSpan,
	type StreamingReveal,
} from "./streaming-fade";
import { rehypeKeepPairedPunctuation } from "./em-dash";
import {
	INLINE_TOKEN_TAG,
	rehypeInlineTokens,
	remarkInlineTokenAnnotations,
	projectAnnotationsToNormalizedMarkdown,
} from "./inline-tokens";
import type { InlineTokenSupport } from "./inline-tokens";
import type { HastElement } from "./nodes";
import { useMarkdownDefinition } from "./definition";
import type { MarkdownDefinition } from "./definition";
import { splitStableMarkdownBlocks } from "./stable-blocks";
import { exceedsMarkdownParseBudget } from "./render-budget";

/** 文件 / 链接 badge 的公共样式：半透明主题色底与主题文字，不加边框。 */
const LINK_BADGE_CLASS =
	"inline-flex max-w-full items-center gap-1 rounded-md bg-primary/10 px-1.5 py-px align-middle text-[13px] font-medium text-primary no-underline transition-colors hover:bg-primary/20";

/**
 * 用户气泡里的网址改按正文排版。胶囊是 `inline-flex` + 单行 `truncate`：GFM 会把「网址 + 紧挨着的
 * 中文」整段识别成一个 autolink，文字再长也只留第一行，其余整句被省略号吞掉——气泡里看起来就是
 * 一块读不到内容的色条。这里换成可跨行的行内盒，链接文字始终完整可见，仍保留主题色与右键菜单；
 * 胶囊靠 `gap-1` 分开图标与文字，行内盒没有 gap，改由末位的选择器给 favicon 盒补同样的间距。
 */
const LINK_INLINE_CLASS =
	"inline rounded bg-primary/10 px-1 font-medium text-primary no-underline transition-colors hover:bg-primary/20 [&>span:first-child]:mr-1";

const remarkPlugins = [remarkGfm, ...richRemarkPlugins];

const MarkdownCodeLiveContext = createContext(false);

function cn(...parts: Array<string | false | null | undefined>): string {
	return parts.filter(Boolean).join(" ");
}

export interface MarkdownContentProps {
	host?: MarkdownHost;
	definition?: MarkdownDefinition;
	text: string;
	isStreamingTail?: boolean;
	className?: string;
	theme: "light" | "dark";
	labels: MarkdownLabels;
	getFileIconClass: (fileName: string) => string;
	onOpenFile: (path: string) => void;
	/** 在系统文件管理器中定位文件；传入后文件徽标右键出现「在访达中显示」。 */
	onRevealFile?: (path: string) => void;
	/** `alternate` 为 true 时改用非默认的打开方式（右键第二项、⌘/Ctrl+点击）。 */
	onOpenUrl: OpenUrlHandler;
	/** 传入即启用行内 token 渲染；仅用户消息需要，助手 markdown 不受影响。 */
	inlineTokens?: InlineTokenSupport;
	/**
	 * 用户气泡传入：网址按正文排版（可跨行、不截断）。胶囊是单行 `truncate`，而 GFM 会把
	 * 「网址 + 紧邻的中文」识别成一个链接，长消息会只剩第一行可见；助手回复没有气泡底色，保持胶囊。
	 */
	wrapLinks?: boolean;
}

/** 绝对路径形式的链接文字（POSIX、Windows 盘符、UNC、~/）。相对路径保留原样，用于同名文件的区分。 */
const ABSOLUTE_PATH_LABEL = /^(?:\/|[A-Za-z]:[\\/]|\\\\|~\/)/;

function basename(path: string): string {
	const normalized = path.replace(/[\\/]+$/, "");
	const idx = Math.max(normalized.lastIndexOf("/"), normalized.lastIndexOf("\\"));
	return idx === -1 ? normalized : normalized.slice(idx + 1);
}

interface MarkdownDocumentProps {
	components: Components;
	definition: MarkdownDefinition;
	inlineTokens?: InlineTokenSupport;
	live: boolean;
	text: string;
	/** 流式尾块里仍在淡入的放出区间，与本文档在整段显示文本中的起始下标。 */
	reveals?: readonly StreamingReveal[];
	revealOffset?: number;
}

/**
 * 一块已经冻结或仍在增长的 markdown。独立 memo：流式时只有 tail 的 `text` 变，
 * 已提交块不会跟着整篇重跑 remark；流式结束后分块结构保持不变，已提交块不会重挂。
 */
const MarkdownDocumentContent = memo(function MarkdownDocumentContent({
	components,
	definition,
	inlineTokens,
	live,
	text,
	reveals,
	revealOffset = 0,
}: MarkdownDocumentProps): JSX.Element {
	const hasStructuredAnnotations = inlineTokens?.annotations !== undefined;
	const markdownSource = useMemo(() => normalizeLocalFileLinksInMarkdown(text), [text]);
	// 改写过本地文件链接的源码与显示文本坐标对不上，这时不淡入，免得包错位置。
	const fadeReveals = reveals && reveals.length > 0 && markdownSource === text ? reveals : undefined;
	const rehypePlugins = useMemo(() => {
		const plugins: NonNullable<Options["rehypePlugins"]> = [rehypeKeepPairedPunctuation, ...(definition.rehypePlugins ?? [])];
		if (fadeReveals) plugins.push(rehypeStreamingFade(fadeReveals, revealOffset));
		if (inlineTokens && !hasStructuredAnnotations) plugins.push(() => rehypeInlineTokens(inlineTokens.parse));
		return plugins.length > 0 ? plugins : undefined;
	}, [fadeReveals, revealOffset, hasStructuredAnnotations, inlineTokens, definition]);
	const normalizedAnnotations = useMemo(
		() =>
			inlineTokens?.annotations
				? projectAnnotationsToNormalizedMarkdown(text, markdownSource, inlineTokens.annotations)
				: undefined,
		[text, inlineTokens?.annotations, markdownSource],
	);
	const activeRemarkPlugins = useMemo(
		() =>
			normalizedAnnotations?.length
				? [
						...remarkPlugins,
						...(definition.remarkPlugins ?? []),
						() => remarkInlineTokenAnnotations(normalizedAnnotations),
					]
				: [...remarkPlugins, ...(definition.remarkPlugins ?? [])],
		[normalizedAnnotations, definition],
	);
	const resolvedComponents = useMemo(
		() => ({ ...components, ...definition.components, ...definition.elements }),
		[components, definition],
	);
	return (
		<MarkdownCodeLiveContext.Provider value={live}>
			<ReactMarkdown
				remarkPlugins={activeRemarkPlugins}
				rehypePlugins={rehypePlugins}
				components={resolvedComponents}
				urlTransform={chatUrlTransform}
			>
				{markdownSource}
			</ReactMarkdown>
		</MarkdownCodeLiveContext.Provider>
	);
});

/** 纯文本退路与正文同一排版：内容照旧可读、可复制，只是不再经过 markdown。 */
const PLAIN_TEXT_CLASS = "my-1.5 whitespace-pre-wrap text-[14px] leading-[1.6] text-foreground";

/**
 * 解析或渲染失败只退回这一块的纯文本：没有这层边界，一条回复出错就会冒泡到路由，
 * 整个会话页变空，且历史里存着这条回复，重开会话也打不开。文本一变就重试。
 *
 * 超出解析预算的正文直接按纯文本渲染：一次整篇解析会把主线程锁住，界面在消息
 * 发出去之前就已经卡死，见 `render-budget.ts`。
 */
const MarkdownDocument = memo(function MarkdownDocument(props: MarkdownDocumentProps): JSX.Element {
	const plain = useMemo(() => exceedsMarkdownParseBudget(props.text), [props.text]);
	if (plain) return <p className={PLAIN_TEXT_CLASS}>{props.text}</p>;
	return (
		<PreviewErrorBoundary
			resetKey={props.text}
			fallback={<p className={PLAIN_TEXT_CLASS}>{props.text}</p>}
		>
			<MarkdownDocumentContent {...props} />
		</PreviewErrorBoundary>
	);
});

/**
 * Memo'd markdown renderer for chat text blocks. Host injects file/url handlers and theme.
 *
 * `components` 映射的函数引用必须在 streaming 期间保持稳定：React 把 components.p 等
 * 当成元素类型；引用一变就会整树 remount，`.streaming-chunk` 的 CSS 入场动画对已有
 * 文本整段重播，表现为 text block 高频闪烁。labels / 回调通过 ref 读取，不进 deps。
 */
export const MarkdownContent = memo(function MarkdownContent({
	text,
	isStreamingTail = false,
	className,
	theme,
	labels,
	getFileIconClass,
	onOpenFile,
	onRevealFile,
	onOpenUrl,
	inlineTokens,
	wrapLinks = false,
	definition: definitionOverride,
	host,
}: MarkdownContentProps): JSX.Element {
	const inheritedDefinition = useMarkdownDefinition();
	const definition = definitionOverride ?? inheritedDefinition;
	const definitionRef = useRef(definition);
	definitionRef.current = definition;
	// 长文本直接给出全文，不走 reveal（见 STREAM_ANIMATE_MAX_CHARS）。
	const { text: displayText, reveals } = useStreamingDisplayText(text, shouldRevealStreamingTail(text, isStreamingTail));
	const frozenBlocksRef = useRef(false);
	if (isStreamingTail && !inlineTokens) frozenBlocksRef.current = true;
	const splitDocuments = frozenBlocksRef.current && !inlineTokens;
	// 分块方式在实例存活期间不能变，否则已上屏的块会合并重挂；A/B 切换对新消息生效，掉帧降级不影响它。
	const [splitOptions] = useState(() => ({ paragraphs: !(isStreamingMotionForced() && getStreamingMotion() === "classic") }));
	const candidateSplit = useMemo(
		() => splitDocuments ? splitStableMarkdownBlocks(displayText, splitOptions) : null,
		[displayText, splitDocuments, splitOptions],
	);
	// Keep small replies responsive; bound full parsing of long tails without splitting
	// paragraphs/lists/reference definitions into semantically different documents.
	const tailLength = (candidateSplit?.tail ?? displayText).length;
	// 尾块长度会在新空行处归零，单靠它会让节流间隔反复落回 0，所以并入整体长度做单调兜底。
	const renderInterval = resolveStreamRenderInterval(displayText.length, tailLength);
	const previousText = useRef(displayText);
	const replaced = !displayText.startsWith(previousText.current);
	previousText.current = displayText;
	const renderText = useRenderSnapshot(displayText, true, isStreamingTail && renderInterval > 0 && !replaced, renderInterval);

	const labelsRef = useRef(labels);
	const getFileIconClassRef = useRef(getFileIconClass);
	const onOpenFileRef = useRef(onOpenFile);
	const onRevealFileRef = useRef(onRevealFile);
	const onOpenUrlRef = useRef(onOpenUrl);
	const inlineTokensRef = useRef(inlineTokens);
	const wrapLinksRef = useRef(wrapLinks);
	labelsRef.current = labels;
	getFileIconClassRef.current = getFileIconClass;
	onOpenFileRef.current = onOpenFile;
	onRevealFileRef.current = onRevealFile;
	onOpenUrlRef.current = onOpenUrl;
	inlineTokensRef.current = inlineTokens;
	wrapLinksRef.current = wrapLinks;

	const components = useMemo<Components>(
		() => ({
			h1: ({ children }) => (
				<h1 className="mb-3 mt-4 text-[20px] font-bold leading-tight text-foreground">{children}</h1>
			),
			h2: ({ children }) => (
				<h2 className="mb-2 mt-3.5 text-[17px] font-bold leading-tight text-foreground">{children}</h2>
			),
			h3: ({ children }) => (
				<h3 className="mb-2 mt-3 text-[15px] font-semibold leading-tight text-foreground">{children}</h3>
			),
			h4: ({ children }) => <h4 className="mb-1.5 mt-2.5 text-[14px] font-semibold text-foreground">{children}</h4>,
			p: ({ children }) => <p className="my-1.5 text-[14px] leading-[1.6] text-foreground">{children}</p>,
			ul: ({ children }) => (
				<ul className="md-bullet-list my-1.5 text-[14px] leading-[1.6] text-foreground">{children}</ul>
			),
			ol: ({ children }) => (
				<ol className="my-1.5 ml-4 list-decimal space-y-0.5 text-[14px] leading-[1.6] text-foreground marker:text-primary">
					{children}
				</ol>
			),
			li: ({ children }) => <li>{children}</li>,
			img: ({ src, alt, title }) => <MarkdownImage src={src} alt={alt} title={title} labels={labelsRef.current} />,
			code: function MarkdownCode({ className: codeClassName, children }) {
				const live = useContext(MarkdownCodeLiveContext);
				const raw = String(children);
				if (codeClassName?.includes("math-inline") || codeClassName?.includes("math-display")) {
					return <Formula source={raw.replace(/\n$/, "")} display={codeClassName.includes("math-display")} live={live} labels={labelsRef.current} />;
				}
				const isBlock = (codeClassName?.startsWith("language-") ?? false) || raw.includes("\n");
				if (isBlock) {
					const lang = codeClassName?.replace("language-", "") ?? "";
					const code = raw.replace(/\n$/, "");
					const CodeBlock = definitionRef.current.codeBlock ?? BuiltinCodeBlock;
					return <CodeBlock lang={lang} code={code} theme={theme} labels={labelsRef.current} live={live} />;
				}
				return <code data-md-inline-code="" className="rounded bg-foreground/[0.08] px-1 py-0.5 text-[13px] text-foreground">{children}</code>;
			},
			pre: ({ children }) => <>{children}</>,
			blockquote: ({ children }) => (
				<blockquote className="my-2 border-l-2 border-primary/10 pl-3 text-[14px] italic text-muted-foreground">
					{children}
				</blockquote>
			),
			table: ({ children }) => <MarkdownTable>{children}</MarkdownTable>,
			thead: ({ children }) => <MarkdownTableHead>{children}</MarkdownTableHead>,
			tbody: ({ children }) => <MarkdownTableBody>{children}</MarkdownTableBody>,
			tr: ({ children }) => <MarkdownTableRow>{children}</MarkdownTableRow>,
			// style 透传：remark-gfm 把 GFM 的列对齐（`|---:|`）写在这里。
			th: ({ children, style }) => <MarkdownTableHeaderCell style={style}>{children}</MarkdownTableHeaderCell>,
			td: ({ children, style }) => <MarkdownTableCell style={style}>{children}</MarkdownTableCell>,
			hr: () => <hr className="my-3 border-border" />,
			a: ({ href, children }) => {
				const kind = classifyMarkdownLink(href);
				if (kind.type === "file") {
					const fileName = basename(kind.path);
					// 模型偶尔把整条绝对路径写成 label，徽标里只留文件名，完整路径仍在 title 里。
					const label =
						typeof children === "string" && ABSOLUTE_PATH_LABEL.test(children.trim()) ? basename(children.trim()) : children;
					return (
						<FileLinkBadge
							path={kind.path}
							className={cn(LINK_BADGE_CLASS, "cursor-pointer")}
							menuLabels={labelsRef.current.fileLink}
							onOpen={(path) => onOpenFileRef.current(path)}
							onReveal={onRevealFileRef.current ? (path) => onRevealFileRef.current?.(path) : undefined}
						>
							<span className={cn(getFileIconClassRef.current(fileName), "h-3.5 w-3.5 shrink-0")} />
							<span className="truncate">{label}</span>
						</FileLinkBadge>
					);
				}
				if (kind.type === "url") {
					return (
						<UrlLinkBadge
							url={kind.url}
							className={wrapLinksRef.current ? LINK_INLINE_CLASS : LINK_BADGE_CLASS}
							menuLabels={labelsRef.current.urlLink}
							onOpen={(...args) => onOpenUrlRef.current(...args)}
						>
							<WebsiteIcon href={kind.url} />
							{wrapLinksRef.current ? children : <span className="truncate">{children}</span>}
						</UrlLinkBadge>
					);
				}
				// 邮件地址交给宿主（系统邮件客户端）：内置浏览器不承载 mailto，
				// 也不能让它落到 <span> 上变成点不动的文字。
				if (/^mailto:/i.test(kind.href)) {
					return (
						<a
							href={kind.href}
							title={kind.href}
							className="text-chart-2 underline decoration-chart-2/30"
							onClick={(event) => {
								event.preventDefault();
								onOpenUrlRef.current(kind.href);
							}}
						>
							{children}
						</a>
					);
				}
				// fragment / unknown: never target=_blank — that opens the OS browser
				// for misclassified local paths. Keep visible but non-navigating.
				return (
					<span className="text-chart-2 underline decoration-chart-2/30" title={kind.href || undefined}>
						{children}
					</span>
				);
			},
			strong: ({ children }) => <strong className="font-semibold text-foreground">{children}</strong>,
			[STREAMING_FADE_TAG]: StreamingFadeSpan,
			"astravia-svg": ({ node }: { node?: HastElement }) => {
				const source = node?.properties?.source;
				const rich = labelsRef.current.rich ?? defaultRichContentLabels;
				return typeof source === "string" ? <SvgPreview source={source} label={rich.svg} failed={rich.failed} live /> : null;
			},
			em: ({ children }) => <em className="italic">{children}</em>,
			// 行内 token：与输入框里的胶囊同款（半透明主题色底，align-middle 对齐正文）。
			[INLINE_TOKEN_TAG]: ({ node }: { node?: HastElement }) => {
				const properties = node?.properties ?? {};
				const kind = String(properties["data-token-kind"] ?? "");
				const value = String(properties["data-token-value"] ?? "");
				if (!kind || !value) return null;
				if (kind === "image") {
					return (
						<InlineTokenChip
							icon="icon-[solar--gallery-linear]"
							label={inlineTokensRef.current?.getImageLabel(value) ?? basename(value)}
							title={basename(value)}
						/>
					);
				}
				if (kind === "skill") {
					const ability = inlineTokensRef.current?.getSkill?.(value);
					return (
						<InlineTokenChip
							iconNode={<SkillTypeIcon icon={ability?.icon} className="h-3 w-3" />}
							label={ability?.label ?? value}
							title={value}
						/>
					);
				}
				if (kind === "plugin") {
					const plugin = inlineTokensRef.current?.getPlugin?.(value);
					const iconUrl = plugin?.icon && !plugin.icon.startsWith("solar:") ? plugin.icon : undefined;
					return (
						<InlineTokenChip
							icon={iconUrl ? undefined : "icon-[solar--widget-2-linear]"}
							iconUrl={iconUrl}
							label={plugin?.label ?? value}
							title={value}
						/>
					);
				}
				if (kind === "connector") {
					const connector = inlineTokensRef.current?.getConnector?.(value);
					return (
						<InlineTokenChip
							icon="icon-[solar--plug-circle-linear]"
							iconUrl={connector?.iconUrl}
							label={connector?.label ?? value}
							title={value}
						/>
					);
				}
				if (kind === "member") {
					const member = inlineTokensRef.current?.getMember?.(value);
					const handle = String(properties["data-token-handle"] ?? value);
					if (!member) return <>{`@${handle}`}</>;
					return (
						<InlineTokenChip
							iconNode={
								member.avatar ? (
									<img
										src={member.avatar}
										alt=""
										draggable={false}
										className="h-3 w-3 rounded-full object-cover"
									/>
								) : undefined
							}
							label={`@${member.label || handle}`}
							title={member.meta ? `${member.label || handle} · ${member.meta}` : handle}
							tone="member"
						/>
					);
				}
				const isDirectory = properties["data-token-directory"] === "true";
				const fileName = basename(value);
				return (
					<InlineTokenChip
						asButton
						icon={isDirectory ? "icon-[solar--folder-linear]" : getFileIconClassRef.current(fileName)}
						label={fileName}
						title={value}
						onClick={() => onOpenFileRef.current(value)}
					/>
				);
			},
		}),
		// theme 进 deps：代码块高亮主题变化时需要换组件树。其余 host 注入值走 ref。
		[theme],
	);

	// 分段 span 一旦挂上就保留到实例卸载：结束时若把 rehype 插件撤掉，整个尾块会重建 DOM，
	// 表现为回复结尾「卡一下」。「最新短语略暗」只挂在包裹类上，撤掉包裹类就恢复全亮，DOM 不动。
	// 切块一旦启用就保持到实例卸载：流式结束时 `animateChunks` 要等 settle 才关，若此刻把
	// 已冻结块并回单一文档，已上屏的节点会整段重挂并再包成 `.streaming-chunk` 重放淡入。
	// 稳定块只按已闭合的顶层围栏切分，分块与整篇渲染结果一致，因此结束后不需要再合并。
	const split = useMemo(
		() => renderText === displayText ? candidateSplit : splitDocuments ? splitStableMarkdownBlocks(renderText, splitOptions) : null,
		[renderText, displayText, candidateSplit, splitDocuments, splitOptions],
	);
	const committed = split?.committed ?? [];
	const tail = split ? split.tail : renderText;
	const documents = tail.length > 0 || committed.length === 0 ? [...committed, tail] : committed;
	// 长尾块降频解析时不淡入：放出记录每次都变，会绕过降频逐次重解析。
	const activeReveals = renderInterval === 0 ? reveals : [];
	let offset = 0;

	// overflow-wrap:anywhere 而不是 break-words（break-word）：两者都能在行尾断开超长词，
	// 但只有 anywhere 会同时收缩元素的 min-content 宽度。sha256、URL、base64 这类没有断点的串
	// 在以内容定宽的祖先里（表格单元格、行内 code、max-w 气泡）会把盒子撑开再溢出到旁人身上，
	// 表现就是「文字叠到旁边的列里」。
	return (
		<MarkdownHostProvider host={host}><div className={cn("markdown-body [overflow-wrap:anywhere]", className)}>
			{documents.map((block, index) => {
				const start = offset;
				offset += block.length;
				const end = offset;
				const isTail = index === committed.length;
				// 刚冻结的块里可能还有字没淡入完：只在重叠期间传，其余时候保持 undefined，memo 才挡得住重解析。
				const fading = activeReveals.some((reveal) => reveal.end > start && reveal.start < end);
				return (
					<MarkdownDocument
						// 按次序做 key：尾块冻结时沿用原实例，已上屏的节点不重挂。
						key={index}
						components={components}
						definition={definition}
						inlineTokens={isTail ? inlineTokens : undefined}
						live={isTail && isStreamingTail}
						text={block}
						reveals={fading ? activeReveals : undefined}
						revealOffset={start}
					/>
				);
			})}
		</div></MarkdownHostProvider>
	);
});
