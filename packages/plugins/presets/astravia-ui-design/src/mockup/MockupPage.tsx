import { useTranslation } from "@astravia-org/plugin-sdk";
import { memo, useEffect, useMemo, useRef } from "react";
import { layoutMockup } from "./layout";
import { renderMockup } from "./render";
import type { MockupOptions, MockupShot } from "./types";

/** 预览 backing canvas 最长边上限，防止高缩放倍率下分配超大 GPU 纹理。 */
const MAX_PREVIEW_EDGE = 4096;

/** 工作台里正在拖的东西：来自左侧缩略图列表，或渲染区里已有的一格。 */
export type MockupDrag = { kind: "rail"; frameId: string } | { kind: "shot"; index: number };

interface MockupPageProps {
	/** 本页的画框，已按导出顺序切好。 */
	shots: MockupShot[];
	/** 本页第一格在整个序列里的下标——回调一律用全局下标，页只是它的一个视图。 */
	offset: number;
	/** 本页留几格。末页画框不满时空位照样占宽，多页叠起来才对得齐。 */
	slots: number;
	options: MockupOptions;
	brandLogo: CanvasImageSource | null;
	/** Per-shot capture error, keyed by frame id. */
	errors: ReadonlyMap<string, string>;
	/**
	 * 位图的光栅化倍率，只决定 canvas 的像素密度，不参与布局——页面在世界坐标里
	 * 排版，屏幕缩放由外层 world 的 CSS transform 承担。手势进行中它保持不变
	 * （位图被 CSS 拉伸），视图落定后工作台再把它对齐到最终缩放，文字才是锐的。
	 */
	rasterScale: number;
	selectedFrameId: string | null;
	drag: MockupDrag | null;
	onSelect(frameId: string | null): void;
	onRetry(frameId: string): void;
	onDragShot(index: number): void;
	onDragEnd(): void;
	/** 落在某一格上：来自列表就插到它前面，来自渲染区就与它互换。 */
	onDropAt(index: number): void;
}

/**
 * 一页渲染图，由导出用的同一个渲染器画出来。命中区不重复推导几何：
 * layout 的 rects 再以透明 div 铺一层，负责选中、拖拽换位和重试入口。
 *
 * 整个组件都在被 transform 缩放的 world 层里：尺寸一律世界坐标。选中框、
 * 报错卡片这些「屏幕元素」按 `--astravia-design-lscale` 反向缩放保持恒定视觉大小。
 */
export const MockupPage = memo(function MockupPage({
	shots,
	offset,
	slots,
	options,
	brandLogo,
	errors,
	rasterScale,
	selectedFrameId,
	drag,
	onSelect,
	onRetry,
	onDragShot,
	onDragEnd,
	onDropAt,
}: MockupPageProps) {
	const { t } = useTranslation();
	const canvasRef = useRef<HTMLCanvasElement | null>(null);
	const layout = useMemo(() => layoutMockup(shots, options, slots), [shots, options, slots]);

	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas || rasterScale <= 0 || layout.width <= 0) return;
		const dpr = window.devicePixelRatio || 1;
		const rawScale = rasterScale * dpr;
		const longest = Math.max(layout.width, layout.height) * rawScale;
		const effectiveScale = longest > MAX_PREVIEW_EDGE ? (rawScale * MAX_PREVIEW_EDGE) / longest : rawScale;
		const targetWidth = Math.max(1, Math.round(layout.width * effectiveScale));
		const targetHeight = Math.max(1, Math.round(layout.height * effectiveScale));
		const g = canvas.getContext("2d");
		// happy-dom / 无 GPU 环境下拿不到 2D 上下文：只同步尺寸即可，命中区照旧可用。
		if (!g) {
			if (canvas.width !== targetWidth) canvas.width = targetWidth;
			if (canvas.height !== targetHeight) canvas.height = targetHeight;
			return;
		}
		const rafId = window.requestAnimationFrame(() => {
			if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
				canvas.width = targetWidth;
				canvas.height = targetHeight;
			} else {
				g.clearRect(0, 0, targetWidth, targetHeight);
			}
			renderMockup(g, shots, options, layout, effectiveScale, brandLogo);
		});
		return () => window.cancelAnimationFrame(rafId);
	}, [shots, options, layout, rasterScale, brandLogo]);

	if (layout.width <= 0) return null;

	return (
		<div
			className={`relative ${options.transparent ? "astravia-design-checkerboard" : ""}`}
			style={{ width: layout.width, height: layout.height }}
		>
			<canvas ref={canvasRef} className="block h-full w-full" aria-label={t("mockup.preview.alt")} role="img" />
			{layout.rects.map((rect, index) => {
				const shot = shots[index];
				if (!shot) return null;
				const globalIndex = offset + index;
				const error = errors.get(shot.frameId);
				const selected = selectedFrameId === shot.frameId;
				const dragging = drag?.kind === "shot" && drag.index === globalIndex;
				return (
					// biome-ignore lint/a11y/noStaticElementInteractions: drag/选中面板铺在 canvas 上，语义由右侧选项区承担
					<div
						key={shot.frameId}
						draggable={!error}
						aria-label={shot.title}
						onDragStart={() => onDragShot(globalIndex)}
						onDragEnd={onDragEnd}
						onDragOver={(event) => {
							if (!drag) return;
							event.preventDefault();
							event.stopPropagation();
						}}
						onDrop={(event) => {
							event.preventDefault();
							event.stopPropagation();
							onDropAt(globalIndex);
						}}
						// 指针事件不能上浮到预览区：那层会把拖动当成平移画布。
						onPointerDown={(event) => event.stopPropagation()}
						onClick={() => onSelect(selected ? null : shot.frameId)}
						title={shot.title}
						className={`astravia-design-mockup-hit absolute flex items-center justify-center rounded-md ${
							error
								? "bg-black/55"
								: dragging
									? "cursor-grabbing opacity-60"
									: selected
										? "astravia-design-mockup-hit-selected cursor-grab"
										: "astravia-design-mockup-hit-hover cursor-grab"
						}`}
						style={{
							left: rect.x,
							top: rect.y,
							width: rect.width,
							height: rect.height,
						}}
					>
						{error ? (
							<div
								className="flex flex-col items-center gap-2 p-3 text-center"
								style={{ transform: "scale(var(--astravia-design-lscale, 1))" }}
							>
								<span className="text-xs font-medium text-white">{t("mockup.shot.failed")}</span>
								<span className="line-clamp-2 text-[10px] text-white/70">{error}</span>
								<button
									type="button"
									onClick={(event) => {
										event.stopPropagation();
										onRetry(shot.frameId);
									}}
									className="rounded-lg bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground hover:opacity-90"
								>
									{t("mockup.shot.retry")}
								</button>
							</div>
						) : null}
					</div>
				);
			})}
		</div>
	);
});
