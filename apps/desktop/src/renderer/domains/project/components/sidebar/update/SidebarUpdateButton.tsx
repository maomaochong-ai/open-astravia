import { UpdateEntryButtonFace } from "@astravia-org/theme-ui/shared";
import type { JSX } from "react";
import { useSidebarUpdateButtonModel } from "./useSidebarUpdateButtonModel";

/**
 * 侧栏顶部的更新入口：图标与样式对齐上游（主色实底 + 箭头向下），点击一律打开更新对话框，
 * 下载、看进度、重启、重试都在那里完成。与上游不同的是它在「发现新版本 → 下载完成」这段常驻，
 * 下载中把进度画成**液面**：亮面自下而上长满，既不是转圈的环，25px 内也能读出走到哪。
 */
export function SidebarUpdateButton(): JSX.Element | null {
	const model = useSidebarUpdateButtonModel();

	if (!model) return null;

	return (
		<UpdateEntryButtonFace
			phase={model.phase}
			percent={model.percent}
			label={model.label}
			onClick={model.onOpen}
		/>
	);
}
