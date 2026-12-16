// 走子路径而不是 markdown 入口：入口会连带 MarkdownContent，把整个渲染栈拉进首屏。
import { HostMarkdownProvider } from "@astravia-org/theme-ui/markdown/host-markdown";
import type { HostMarkdownRenderer, MarkdownProps } from "@astravia-org/theme-ui/markdown/host-markdown";
import { lazy, Suspense } from "react";
import type { ReactNode } from "react";

// 插件才会用到 Markdown 栈（react-markdown、高亮、公式等），首屏不该为它买单。
const LazyRendererMarkdown = lazy(async () => ({
	default: (await import("@shared/components/RendererMarkdownContent")).RendererMarkdownContent,
}));

/** 栈加载完成前先以原样文本占位，避免插件视图出现空白。 */
const PluginMarkdownRenderer: HostMarkdownRenderer = function PluginMarkdownRenderer(props: MarkdownProps) {
	return (
		<Suspense
			fallback={<div className={`whitespace-pre-wrap${props.className ? ` ${props.className}` : ""}`}>{props.text}</div>}
		>
			<LazyRendererMarkdown {...props} />
		</Suspense>
	);
};

/** 在渲染根部挂一次，让插件视图里的 `<Markdown>` 走宿主与聊天区同一个渲染器。 */
export function PluginMarkdownProvider({ children }: { readonly children: ReactNode }): JSX.Element {
	return <HostMarkdownProvider renderer={PluginMarkdownRenderer}>{children}</HostMarkdownProvider>;
}
