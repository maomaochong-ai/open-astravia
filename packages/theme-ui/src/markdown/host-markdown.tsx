import { createContext, useContext } from "react";
import type { ComponentType, ReactElement, ReactNode } from "react";

export interface MarkdownProps {
	readonly text: string;
	/** 解析相对文件链接的基准目录；省略时取当前会话所在项目。 */
	readonly cwd?: string | null;
	/** 正在流式输出的尾部块：渲染器据此做渐显并放宽对未闭合语法的处理。 */
	readonly isStreamingTail?: boolean;
	readonly className?: string;
}

/** 宿主提供的渲染器：把文案、主题、文件与链接处理接好后的 Markdown。 */
export type HostMarkdownRenderer = ComponentType<MarkdownProps>;

const HostMarkdownContext = createContext<HostMarkdownRenderer | null>(null);

/** 宿主在根部挂载一次。插件不直接使用它，只用 `Markdown`。 */
export function HostMarkdownProvider({
	renderer,
	children,
}: {
	readonly renderer: HostMarkdownRenderer;
	readonly children: ReactNode;
}): ReactElement {
	return <HostMarkdownContext.Provider value={renderer}>{children}</HostMarkdownContext.Provider>;
}

/**
 * 用宿主自己的 Markdown 渲染器渲染文本，规则与聊天区一致（代码高亮、公式、Mermaid、
 * 文件徽标、链接处理）。未接入渲染器时（测试、旧宿主）退回为原样文本，不抛错。
 */
export function Markdown(props: MarkdownProps): ReactElement {
	const Renderer = useContext(HostMarkdownContext);
	if (Renderer) return <Renderer {...props} />;
	return <div className={`whitespace-pre-wrap${props.className ? ` ${props.className}` : ""}`}>{props.text}</div>;
}
