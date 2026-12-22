import { useTranslation } from "@astravia-org/plugin-sdk";
import { ButtonGroup, ButtonGroupItem } from "@astravia-org/ui";
import { memo, type ReactNode } from "react";
import type { CornerDensity } from "./responsive";
import { ExportMenu, type MaterialAction, type MaterialProgress } from "./ExportMenu";

interface CanvasCornerActionsProps {
	/** 查看模式的横幅压在画布顶部，按钮组要给它让位。 */
	offsetTop: number;
	historyOpen: boolean;
	onExport(): void;
	/** 「下载素材」下拉：每帧完整内容的原图 / PDF，直接落文件（与渲染图工作台分开）。 */
	materials: {
		selectedCount: number;
		totalCount: number;
		progress: MaterialProgress | null;
		onPick(action: MaterialAction): void;
	};
	onToggleHistory(): void;
	/** 画布变窄时的档位（见 responsive.ts）；缺省 full。 */
	density?: CornerDensity;
	/** 按钮组最右端的内容（设计 / 交互开关）。 */
	trailing?: ReactNode;
}

const icons = {
	history: (
		<svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
			<path d="M3 12a9 9 0 1 0 3-6.7L3 8" strokeLinecap="round" strokeLinejoin="round" />
			<path d="M3 4v4h4" strokeLinecap="round" strokeLinejoin="round" />
			<path d="M12 7.5V12l3 2" strokeLinecap="round" strokeLinejoin="round" />
		</svg>
	),
};

/**
 * 画布右上角的动作按钮组：版本历史 / 导出，使用宿主 ButtonGroup 胶囊；
 * 最右端的设计 / 交互开关由调用方传入（同样是 ButtonGroup）。
 *
 * 不放进 ControlBar：那一排是「用什么工具画」（选择、拖手、画框、备注、缩放；备注显隐开关也在那里），
 * 这些不是画布工具，混进去还会让本来就长的 dock 再长一截。
 */
export const CanvasCornerActions = memo(function CanvasCornerActions({
	offsetTop,
	historyOpen,
	onExport,
	materials,
	onToggleHistory,
	density = "full",
	trailing,
}: CanvasCornerActionsProps) {
	const { t } = useTranslation();
	return (
		<div
			style={{ top: 12 + offsetTop }}
			className="pointer-events-auto absolute right-3 z-40 flex items-center gap-2"
			// 同历史抽屉：不截断的话画布根会捕获指针，按钮点不动。
			onPointerDown={(event) => event.stopPropagation()}
			onPointerMove={(event) => event.stopPropagation()}
			onPointerUp={(event) => event.stopPropagation()}
		>
			<ButtonGroup variant="glass" className="shrink-0">
				<ButtonGroupItem
					title={t("controlbar.history")}
					aria-label={t("controlbar.history")}
					active={historyOpen}
					icon={icons.history}
					label={density === "full" ? t("controlbar.history") : undefined}
					onClick={onToggleHistory}
				/>
				<ExportMenu
					selectedCount={materials.selectedCount}
					totalCount={materials.totalCount}
					progress={materials.progress}
					onPick={materials.onPick}
					onMakeMockup={onExport}
					iconOnly={density !== "full"}
				/>
			</ButtonGroup>
			{trailing}
		</div>
	);
});
