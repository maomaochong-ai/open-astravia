import { pluginFilePreviewsAtom } from "@shared/store/atoms";
import { AUDIO_EXTENSIONS, IMAGE_EXTENSIONS, VIDEO_EXTENSIONS, getExtension, getPreviewLabel } from "@astravia-org/theme-ui/file-preview/types";
import { PreviewBodyView } from "@astravia-org/theme-ui/file-preview/PreviewBodyView";
import type { FilePreviewItem } from "@astravia-org/theme-ui/file-preview";
import { useAtomValue } from "jotai";
import { usePreviewBodyModel } from "../hooks/usePreviewBodyModel";
import { downloadItem, isPreviewSupported, isTextExtension } from "../preview-utils";
import { EditableTextFileView } from "./EditableTextFileView";
import { PreviewConsentGate } from "./PreviewConsentGate";

export {
	AUDIO_EXTENSIONS,
	IMAGE_EXTENSIONS,
	VIDEO_EXTENSIONS,
	getExtension,
	getPreviewLabel,
	downloadItem,
	isPreviewSupported,
};

/**
 * 扩展名 → 预览组件的分发 + 加载状态机 + 文件实时刷新。
 * 内嵌预览（FilePreviewView）与全局灯箱（FilePreviewDialog）共用。
 */
export function PreviewBody({
	item,
	refreshNonce = 0,
	editable = false,
}: {
	item: FilePreviewItem;
	refreshNonce?: number;
	editable?: boolean;
}): JSX.Element {
	const extension = getExtension(item.name);
	const pluginPreviews = useAtomValue(pluginFilePreviewsAtom);
	const pluginOwnsPreview = pluginPreviews.some((preview) => preview.extensions.includes(extension));
	if (editable && item.path && isTextExtension(extension) && !pluginOwnsPreview) {
		return (
			<EditableTextFileView
				item={{ ...item, path: item.path }}
				refreshNonce={refreshNonce}
			/>
		);
	}
	return (
		<PreviewConsentGate item={item}>
			<ReadonlyPreviewBody item={item} refreshNonce={refreshNonce} />
		</PreviewConsentGate>
	);
}

function ReadonlyPreviewBody({
	item,
	refreshNonce,
}: {
	item: FilePreviewItem;
	refreshNonce: number;
}): JSX.Element {
	const model = usePreviewBodyModel(item, refreshNonce);
	return <PreviewBodyView {...model} />;
}
