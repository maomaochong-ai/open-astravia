import { useTranslation } from "@astravia-org/plugin-sdk";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@astravia-org/ui";
import { useEffect, useState } from "react";
import type { CopyRange } from "../materials/copy-frame-image";
import { frameMenuIcons } from "./FrameMenu";

/** 右键菜单的锚点：frameId + 视口坐标。 */
export interface FrameMenuAnchor {
	frameId: string;
	x: number;
	y: number;
}

interface FrameContextMenuProps {
	anchor: FrameMenuAnchor;
	/** 视口外还有（或可能有）内容：多给一项「复制完整长图」。只看菜单打开那一刻的值。 */
	canCopyFull: boolean;
	onRun(): void;
	onRename(): void;
	onCopyImage(range: CopyRange): void;
	onExportMockup(): void;
	onDelete(): void;
	onClose(): void;
}

const icons = {
	rename: (
		<svg viewBox="0 0 24 24" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
			<path d="M4 20h16M5.5 15.5L15 6a2.1 2.1 0 013 3l-9.5 9.5-4 1 1-4z" strokeLinecap="round" strokeLinejoin="round" />
		</svg>
	),
	copy: (
		<svg viewBox="0 0 24 24" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
			<rect x="9" y="9" width="12" height="12" rx="2" />
			<path d="M15 5H5a2 2 0 00-2 2v10" strokeLinecap="round" />
		</svg>
	),
	copyFull: (
		<svg viewBox="0 0 24 24" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
			<rect x="6" y="2" width="12" height="20" rx="2" />
			<path d="M12 7v10M9.5 14.5L12 17l2.5-2.5" strokeLinecap="round" strokeLinejoin="round" />
		</svg>
	),
	mockup: (
		<svg viewBox="0 0 24 24" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
			<rect x="4" y="2" width="7" height="20" rx="2" />
			<rect x="14" y="6" width="7" height="16" rx="2" />
		</svg>
	),
	remove: (
		<svg viewBox="0 0 24 24" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
			<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" strokeLinecap="round" strokeLinejoin="round" />
		</svg>
	),
};

/**
 * Frame 的右键菜单，使用宿主 Astravia 的 DropdownMenu。
 * 以光标处一个 0×0 的虚拟锚点驱动 radix 菜单，保留「全局单例 + 视口坐标」模型。
 */
export function FrameContextMenu({
	anchor,
	canCopyFull,
	onRun,
	onRename,
	onCopyImage,
	onExportMockup,
	onDelete,
	onClose,
}: FrameContextMenuProps) {
	const { t } = useTranslation();
	// 内容高度是异步量的。菜单开着时撤掉一项，下面的「删除」就会挪到指针底下，所以定住。
	const [showCopyFull] = useState(canCopyFull);

	// 滚动画布时收起菜单，避免菜单悬在原地不跟内容走。
	useEffect(() => {
		window.addEventListener("wheel", onClose, true);
		return () => window.removeEventListener("wheel", onClose, true);
	}, [onClose]);

	return (
		// 菜单 portal 到 body，但 React 事件仍沿组件树冒泡回画布根：不拦住的话，
		// 点菜单项会触发画布的 pointerdown（清空选中并 setPointerCapture），
		// 随后的 click 被改派给画布根，复制项根本没执行；frame 的选中焦点也一起丢了。
		<div
			style={{ display: "contents" }}
			onPointerDown={(event) => event.stopPropagation()}
			onPointerMove={(event) => event.stopPropagation()}
			onPointerUp={(event) => event.stopPropagation()}
			onClick={(event) => event.stopPropagation()}
			onContextMenu={(event) => event.stopPropagation()}
		>
				<DropdownMenu
					open
					modal={false}
					onOpenChange={(open) => {
						if (!open) onClose();
					}}
				>
				<DropdownMenuTrigger asChild>
					<span
						aria-hidden="true"
						className="fixed h-0 w-0"
						style={{ left: `${anchor.x}px`, top: `${anchor.y}px` }}
					/>
				</DropdownMenuTrigger>
				<DropdownMenuContent
					align="start"
					side="bottom"
					sideOffset={0}
					className="min-w-40"
					onCloseAutoFocus={(event) => event.preventDefault()}
					onContextMenu={(event) => event.preventDefault()}
				>
					<DropdownMenuItem onSelect={onRun}>
						{frameMenuIcons.run}
						<span className="min-w-0 flex-1 truncate">{t("canvas.frame.menu.run")}</span>
					</DropdownMenuItem>
					<DropdownMenuItem onSelect={onRename}>
						{icons.rename}
						<span className="min-w-0 flex-1 truncate">{t("canvas.frame.menu.rename")}</span>
					</DropdownMenuItem>
					<DropdownMenuItem onSelect={() => onCopyImage("viewport")}>
						{icons.copy}
						<span className="min-w-0 flex-1 truncate">{t("canvas.frame.menu.copyImage")}</span>
					</DropdownMenuItem>
					{showCopyFull ? (
						<DropdownMenuItem onSelect={() => onCopyImage("full")}>
							{icons.copyFull}
							<span className="min-w-0 flex-1 truncate">{t("canvas.frame.menu.copyFullImage")}</span>
						</DropdownMenuItem>
					) : null}
					<DropdownMenuItem onSelect={onExportMockup}>
						{icons.mockup}
						<span className="min-w-0 flex-1 truncate">{t("canvas.frame.menu.exportMockup")}</span>
					</DropdownMenuItem>
					<DropdownMenuSeparator />
					<DropdownMenuItem onSelect={onDelete} className="text-destructive">
						{icons.remove}
						<span className="min-w-0 flex-1 truncate">{t("canvas.frame.menu.delete")}</span>
					</DropdownMenuItem>
				</DropdownMenuContent>
				</DropdownMenu>
		</div>
	);
}
