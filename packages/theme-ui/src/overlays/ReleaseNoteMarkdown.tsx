import { createContext, type JSX, type MouseEvent, useContext, useState } from "react";
import ReactMarkdown, { type Components, defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import { normalizeReleaseNote } from "./release-note";

const EXTERNAL_LINK_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);
const INLINE_IMAGE = /^data:image\/(?:webp|png|jpeg|gif|avif);base64,/

function isExternalLink(href: string | undefined): href is string {
	if (!href) return false;
	try {
		return EXTERNAL_LINK_PROTOCOLS.has(new URL(href).protocol);
	} catch {
		return false;
	}
}

function isWebImage(src: string | undefined): src is string {
	if (!src) return false;
	if (INLINE_IMAGE.test(src)) return true;
	try {
		return new URL(src).protocol === "https:";
	} catch {
		return false;
	}
}

export interface ReleaseNoteImageTarget {
	readonly src: string;
	readonly alt: string;
}

const OpenImageContext = createContext<((image: ReleaseNoteImageTarget) => void) | undefined>(undefined);

function releaseNoteUrlTransform(url: string, key: string): string {
	return key === "src" && INLINE_IMAGE.test(url) ? url : defaultUrlTransform(url);
}

/**
 * 发布说明的配图托管在 GitHub Release 附件里（或由开发态内嵌成 data URL），
 * 离线、被墙或还没上传时都会加载失败。
 * 加载成功前不占位，失败就整张不渲染：用户看到的和没配图时一样，不出现破图图标。
 * 不用 loading="lazy"：懒加载的图在 display:none 时不会发起请求，永远等不到 onLoad。
 */
function ReleaseNoteImage({ src, alt }: { readonly src?: string; readonly alt?: string }): JSX.Element {
	const [state, setState] = useState<"loading" | "loaded" | "failed">("loading");
	const onOpen = useContext(OpenImageContext);
	// 失败时留一个隐藏标记，让外层段落仍认得「这里只有配图」而收起边距。
	if (!isWebImage(src) || state === "failed") return <span hidden data-release-image="failed" />;
	const loaded = state === "loaded";
	const image = (
		<img
			src={src}
			alt={alt ?? ""}
			decoding="async"
			draggable={false}
			data-release-image={state}
			onLoad={() => setState("loaded")}
			onError={() => setState("failed")}
			className={
				!loaded
					? "hidden"
					: onOpen
						? "block h-auto w-full"
						: "my-2 block h-auto w-full rounded-md border border-border/60"
			}
		/>
	);
	if (!onOpen) return image;
	const open = (event: MouseEvent) => {
		event.preventDefault();
		event.stopPropagation();
		onOpen({ src, alt: alt ?? "" });
	};
	return (
		<button
			type="button"
			aria-label={alt}
			onClick={open}
			className={
				loaded
					? "my-2 block w-full cursor-zoom-in overflow-hidden rounded-md border border-border/60 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
					: "hidden"
			}
		>
			{image}
		</button>
	);
}

/** 更新日志的排版：标题、列表、行内代码要有层次和间距，不依赖宿主的 markdown 样式。 */
const releaseNoteComponents: Components = {
	h1: ({ children }) => <h1 className="mb-2 text-[14px] font-semibold text-foreground">{children}</h1>,
	h2: ({ children }) => (
		<h2 className="mb-1.5 mt-4 text-[13px] font-semibold text-foreground first:mt-0">{children}</h2>
	),
	h3: ({ children }) => <h3 className="mb-1 mt-3 text-[12.5px] font-semibold text-foreground">{children}</h3>,
	// 只装着配图的段落不留外边距：图没加载出来时整段高度为零，和没配图一样。
	p: ({ children }) => <p className="my-1.5 [&:has([data-release-image])]:my-0">{children}</p>,
	img: ({ src, alt }) => <ReleaseNoteImage src={typeof src === "string" ? src : undefined} alt={alt} />,
	ul: ({ children }) => <ul className="my-1.5 list-disc space-y-1.5 pl-5">{children}</ul>,
	ol: ({ children }) => <ol className="my-1.5 list-decimal space-y-1.5 pl-5">{children}</ol>,
	li: ({ children }) => <li className="pl-0.5">{children}</li>,
	strong: ({ children }) => <strong className="font-semibold text-foreground">{children}</strong>,
	// 普通 <a href> 会把整个主窗口导航到该网页且无法返回。外链改走 target=_blank，
	// 由主进程的 window-open handler 交给系统浏览器；其余（相对路径、锚点）只显示文字。
	a: ({ href, children }) =>
		isExternalLink(href) ? (
			<a
				href={href}
				target="_blank"
				rel="noopener noreferrer"
				className="text-primary underline decoration-primary/30 hover:decoration-primary"
			>
				{children}
			</a>
		) : (
			<span>{children}</span>
		),
	code: ({ children }) => (
		<code className="rounded bg-muted px-1 py-0.5 font-mono text-[11.5px] text-foreground">{children}</code>
	),
};

/**
 * 去掉发布说明开头的 `# Astravia x.y.z` 标题与 release-status 注释：
 * 对话框自己有标题与版本号，正文只保留 `## 新增` 起的内容。与主进程的同名处理一致，
 * 渲染侧再兜一次是为了覆盖 GitHub feed 那种先渲染成 HTML、需要先归一化才能识别的输入。
 */
function stripHeading(markdown: string): string {
	return markdown
		.replace(/<!--[\s\S]*?-->/g, "")
		.replace(/^\s*# [^\n]*\n?/, "")
		.trim();
}

/** 更新日志的 Markdown 渲染：设置页预览与更新弹窗共用。 */
export function ReleaseNoteMarkdown({
	children,
	onOpenImage,
}: {
	readonly children: string;
	readonly onOpenImage?: (image: ReleaseNoteImageTarget) => void;
}): JSX.Element {
	return (
		<OpenImageContext.Provider value={onOpenImage}>
			<ReactMarkdown
				remarkPlugins={[remarkGfm]}
				components={releaseNoteComponents}
				urlTransform={releaseNoteUrlTransform}
			>
				{stripHeading(normalizeReleaseNote(children))}
			</ReactMarkdown>
		</OpenImageContext.Provider>
	);
}
