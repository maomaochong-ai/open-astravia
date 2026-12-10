import { createContext, useContext } from "react";
import type { ComponentType, ReactElement, ReactNode } from "react";

export interface FilePreviewProps {
	/** 文件名，须带扩展名：宿主按扩展名选预览器，与文件面板一致。 */
	readonly name: string;
	/** 文件内容。由调用方读好交进来，宿主不替插件读盘，因此不需要额外权限。 */
	readonly data: Blob | ArrayBuffer | Uint8Array;
	/** 加在预览外层；预览会铺满这一层，调用方负责给出高度。 */
	readonly className?: string;
}

/** 宿主提供的预览器：与文件面板、全局预览浮层同一套分派与渲染。 */
export type HostFilePreviewRenderer = ComponentType<FilePreviewProps>;

const HostFilePreviewContext = createContext<HostFilePreviewRenderer | null>(null);

/** 宿主在根部挂载一次。插件不直接使用它，只用 `FilePreview`。 */
export function HostFilePreviewProvider({
	renderer,
	children,
}: {
	readonly renderer: HostFilePreviewRenderer;
	readonly children: ReactNode;
}): ReactElement {
	return <HostFilePreviewContext.Provider value={renderer}>{children}</HostFilePreviewContext.Provider>;
}

/**
 * 用宿主文件面板的预览器内嵌显示一个文件：文档、表格、PDF、图片、文本等走宿主已注册的预览，
 * 不支持的格式显示宿主的「无法预览」。未接入预览器时（测试、旧宿主）只显示文件名，不抛错。
 */
export function FilePreview(props: FilePreviewProps): ReactElement {
	const Renderer = useContext(HostFilePreviewContext);
	if (Renderer) return <Renderer {...props} />;
	return (
		<div
			className={`flex items-center justify-center p-4 text-[12px] text-muted-foreground${props.className ? ` ${props.className}` : ""}`}
		>
			{props.name}
		</div>
	);
}
