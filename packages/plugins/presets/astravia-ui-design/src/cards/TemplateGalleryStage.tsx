import { useTranslation } from "@astravia-org/plugin-sdk";
import { StageDialogContent } from "@astravia-org/theme-ui/plugin-ui";
import { Button, Dialog, DialogClose, DialogDescription, DialogTitle } from "@astravia-org/ui";
import { type ReactNode, useEffect, useState } from "react";
import { designSystemById, useDesignSystems } from "../design-systems/index";
import { useDemoDwell } from "../gallery/use-demo-dwell";
import { PluginScope } from "../plugin-portal";
import { DesignSystemTileContent } from "./DesignSystemTileContent";

interface TemplateGalleryStageProps {
	onApply(systemId: string, name: string): void;
	onClose(): void;
	/** 已应用的体系：宫格里打「当前」徽标，说明换成「当前：X」。 */
	appliedId?: string | null;
	/** 应用执行中：底部按钮转圈并锁住。 */
	busy?: boolean;
	/** 右列附加动作（画布入口的「还原备份」）。 */
	headerActions?: ReactNode;
	/** 上面压着二次确认框时让出 Esc，否则一次按键把两层一起关掉。 */
	escDisabled?: boolean;
	/**
	 * 叠在舞台之上的内容（画布入口的二次确认框）。
	 * 必须渲染在 Dialog 内容内部：Radix 模态弹窗只给自己的内容节点放行指针事件，
	 * portal 到 body 的同级浮层会继承 block-interactivity 的 pointer-events:none，
	 * 按钮可见却点不动；点在浮层上还会被当成「点击外部」先把整个舞台关掉。
	 */
	overlay?: ReactNode;
}

/**
 * 全量设计体系选择的舞台浮层：左侧是四列风格宫格，右侧是标题、当前体系说明与
 * 应用动作。点卡只是选中、点底部「应用」才执行——避免在长列表里手滑误发。
 */
export function TemplateGalleryStage({
	onApply,
	onClose,
	appliedId,
	busy,
	headerActions,
	escDisabled,
	overlay,
}: TemplateGalleryStageProps) {
	const { t } = useTranslation();
	const systems = useDesignSystems();
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const selected = selectedId ? designSystemById(selectedId) : undefined;
	const applied = appliedId ? designSystemById(appliedId) : undefined;
	// 和画廊风格墙同一套预算：静止只铺封面，悬停停留够久的那一张才挂 demo iframe。
	const { demoId, handlersFor } = useDemoDwell();

	// 二次确认框打开时拦住 Esc，别让舞台的关闭层也收到。
	useEffect(() => {
		if (!escDisabled) return;
		const onKeyDown = (event: KeyboardEvent): void => {
			if (event.key !== "Escape") return;
			event.stopPropagation();
			event.preventDefault();
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () => window.removeEventListener("keydown", onKeyDown, true);
	}, [escDisabled]);

	return (
		// portal 只逃出了 DOM，React 事件仍沿组件树冒泡：画布入口的祖先是画布根，它在
		// pointerdown 里无条件 setPointerCapture，会把随后的 click 改派给画布根——不拦下来，
		// 舞台里所有按钮都点不动。wheel / contextmenu 同理。
		<div
			style={{ display: "contents" }}
			onPointerDown={(event) => event.stopPropagation()}
			onPointerMove={(event) => event.stopPropagation()}
			onPointerUp={(event) => event.stopPropagation()}
			onClick={(event) => event.stopPropagation()}
			onWheel={(event) => event.stopPropagation()}
			onContextMenu={(event) => event.stopPropagation()}
		>
			<Dialog
				open
				onOpenChange={(open) => {
					if (!open) onClose();
				}}
			>
				<StageDialogContent
					closeLabel={t("ds.close")}
					onOpenAutoFocus={(event) => event.preventDefault()}
					artwork={
						<PluginScope>
							<div className="flex max-h-[calc(100vh-112px)] min-h-0 w-[min(760px,calc(100vw-420px))] max-w-full flex-col">
								<div className="min-h-0 flex-1 overflow-y-auto p-1.5">
									{systems.length === 0 ? (
										// 体系目录只来自远端，拉不到时说明原因，不给一块没有解释的空白。
										<p className="py-10 text-center text-xs leading-relaxed text-muted-foreground">
											{t("ds.catalog.unavailable")}
										</p>
									) : null}
									<div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-4">
										{systems.map((system) => {
											const isSelected = selectedId === system.id;
											return (
												<button
													key={system.id}
													type="button"
													onClick={() => setSelectedId(isSelected ? null : system.id)}
													{...handlersFor(system.id)}
													className={`flex aspect-[4/3] min-w-0 flex-col gap-1.5 overflow-hidden rounded-xl p-2 text-left transition-all duration-200 ${
														isSelected
															? "bg-primary/5 ring-2 ring-primary"
															: "bg-card hover:-translate-y-0.5 hover:shadow-lg"
													}`}
												>
													<DesignSystemTileContent
														system={system}
														demo={demoId === system.id}
														demoActive={demoId === system.id}
														badge={
															appliedId === system.id ? (
																<span className="shrink-0 rounded-full bg-primary/10 px-1.5 py-px text-[10px] font-medium text-primary">
																	{t("ds.applied.badge")}
																</span>
															) : undefined
														}
													/>
												</button>
											);
										})}
									</div>
								</div>
							</div>
						</PluginScope>
					}
				>
					<PluginScope>
						<div className="flex flex-col">
							<DialogTitle className="text-[20px] leading-snug font-semibold tracking-tight text-foreground">
								{t("ds.title")}
							</DialogTitle>
							<DialogDescription className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
								{applied ? t("ds.applied.current", { name: applied.name }) : t("ds.subtitle")}
							</DialogDescription>
							{headerActions ? <div className="mt-4">{headerActions}</div> : null}
							<p className="mt-4 min-h-8 text-xs leading-relaxed text-muted-foreground">
								{selected ? t(`ds.tagline.${selected.id}`) : t("ds.dialog.pickHint")}
							</p>
							<Button
								variant="primary"
								className="mt-4 w-full"
								disabled={!selected || busy}
								onClick={() => selected && onApply(selected.id, selected.name)}
							>
								{busy ? (
									<span className="size-3 animate-spin rounded-full border-[1.5px] border-primary-foreground/40 border-t-primary-foreground" />
								) : null}
								{selected ? t("ds.apply.named", { name: selected.name }) : t("ds.apply")}
							</Button>
							<DialogClose asChild>
								<Button type="button" variant="field" className="mt-2 w-full">
									{t("ds.confirm.cancel")}
								</Button>
							</DialogClose>
						</div>
						{overlay}
					</PluginScope>
				</StageDialogContent>
			</Dialog>
		</div>
	);
}
