// 走子路径而不是 file-preview 入口：入口会连带编辑器等整套预览视图进首屏。
import { HostFilePreviewProvider } from "@astravia-org/theme-ui/file-preview/host-file-preview";
import type { FilePreviewProps, HostFilePreviewRenderer } from "@astravia-org/theme-ui/file-preview/host-file-preview";
import { lazy, Suspense } from "react";
import type { ReactNode } from "react";

// 只有插件内嵌预览时才需要预览栈（文本高亮、各格式预览分派），首屏不该为它买单。
const LazyEmbeddedFilePreview = lazy(async () => ({
	default: (await import("../../file-preview/components/EmbeddedFilePreview")).EmbeddedFilePreview,
}));

const PluginFilePreviewRenderer: HostFilePreviewRenderer = function PluginFilePreviewRenderer(props: FilePreviewProps) {
	return (
		<Suspense fallback={<div className={props.className} />}>
			<LazyEmbeddedFilePreview {...props} />
		</Suspense>
	);
};

/** 在渲染根部挂一次，让插件视图里的 `<FilePreview>` 走宿主文件面板同一套预览。 */
export function PluginFilePreviewProvider({ children }: { readonly children: ReactNode }): JSX.Element {
	return <HostFilePreviewProvider renderer={PluginFilePreviewRenderer}>{children}</HostFilePreviewProvider>;
}
