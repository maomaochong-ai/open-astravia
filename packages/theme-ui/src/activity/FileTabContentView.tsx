import { cn } from "@astravia-org/ui/utils";
import { type JSX, type ReactNode } from "react";
import { ResizeHandle } from "../layout/ResizeHandle";

/**
 * 预览卡片不画边框，只靠底色和文件树区分：在所在容器的底色上叠一层前景色，深浅主题都成立。
 * 容器底色默认是面板色，独立模式用 `--activity-surface` 声明自己的底色。
 * 改写 `--background` 而不是只换卡片底色，编辑器等内容才会跟着变，不露出两种底。
 */
const PREVIEW_CARD_SURFACE =
	"[--background:color-mix(in_srgb,var(--activity-surface,var(--panel))_95%,var(--foreground))]";

export interface FileTabContentViewProps {
	showTree: boolean;
	showPreview: boolean;
	treeWidth: number;
	onTreeResize: (delta: number) => void;
	/** Host file tree panel. */
	tree: ReactNode;
	/** Host preview panel (null when not showing). */
	preview: ReactNode;
}

/**
 * File tab split layout: tree + optional preview card (separated by whitespace, no divider). Host injects FilesPanel / FilePreviewView.
 */
export function FileTabContentView({
	showTree,
	showPreview,
	treeWidth,
	onTreeResize,
	tree,
	preview,
}: FileTabContentViewProps): JSX.Element {
	return (
		<div className="flex h-full min-h-0 w-full flex-1 overflow-hidden">
			{showTree && (
				<div
					className={
						showPreview
							? "flex h-full min-h-0 shrink-0 flex-col overflow-hidden"
							: "flex h-full min-h-0 flex-1 flex-col overflow-hidden"
					}
					style={showPreview ? { width: treeWidth } : undefined}
				>
					<div className="flex min-h-0 flex-1 flex-col overflow-hidden">{tree}</div>
				</div>
			)}
			{/* 手柄独占树与卡片之间的空隙，不能贴在树的右缘：那里是树的滚动条，盖住后指不到也拖不动。 */}
			{showTree && showPreview && (
				<div className="relative w-2 shrink-0">
					<ResizeHandle side="right" onResize={onTreeResize} />
				</div>
			)}
			{showPreview && preview && (
				<div
					className={cn(
						"mr-2 mb-2 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl bg-background",
						PREVIEW_CARD_SURFACE,
						!showTree && "ml-2",
					)}
				>
					{preview}
				</div>
			)}
		</div>
	);
}
