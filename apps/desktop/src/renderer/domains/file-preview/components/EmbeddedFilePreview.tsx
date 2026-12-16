import { cn } from "@shared/lib/utils";
import type { FilePreviewItem } from "@astravia-org/theme-ui/file-preview";
import type { FilePreviewProps } from "@astravia-org/theme-ui/file-preview/host-file-preview";
import { useEffect, useMemo, useState } from "react";
import { PreviewBody } from "../../file-preview/components/PreviewContent";
import { PreviewErrorBoundary } from "../../file-preview/components/PreviewErrorBoundary";

function byteSize(data: FilePreviewProps["data"]): number {
	return data instanceof Blob ? data.size : data.byteLength;
}

/**
 * 这段字节的 object URL，变化或卸载时撤销。
 * 在 effect 里创建而不是渲染期：StrictMode 的「挂载→清理→再挂载」会在渲染期把
 * 预览正在读的 URL 撤销掉。
 */
function useObjectUrl(data: FilePreviewProps["data"]): string | null {
	const [url, setUrl] = useState<string | null>(null);
	useEffect(() => {
		const next = URL.createObjectURL(data instanceof Blob ? data : new Blob([data as BlobPart]));
		setUrl(next);
		return () => {
			URL.revokeObjectURL(next);
			setUrl(null);
		};
	}, [data]);
	return url;
}

/**
 * 用文件面板同一套预览器就地显示文件内容：插件注册的格式（文档、表格、PDF、图片…）、
 * 文本，或「无法预览」。`plugin-ui` 的 `FilePreview` 由它支撑。
 */
export function EmbeddedFilePreview({ name, data, className }: FilePreviewProps): JSX.Element {
	const url = useObjectUrl(data);
	const item = useMemo<FilePreviewItem | null>(
		() => (url ? { name, url, size: byteSize(data) } : null),
		[name, url, data],
	);
	return (
		<div className={cn("flex h-full min-h-0 flex-col", className)} data-astravia-embedded-file-preview>
			{item ? (
				<PreviewErrorBoundary resetKey={item}>
					<PreviewBody item={item} />
				</PreviewErrorBoundary>
			) : null}
		</div>
	);
}
