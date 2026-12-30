import { cn } from "@astravia-org/ui/utils";
import { AnimatePresence, motion } from "motion/react";
import type { JSX } from "react";
import { type IconLinkRow, IconLinkRowView } from "../shared/IconLinkRowView";

export type ToasterVariant = "info" | "success" | "warning" | "error";

/**
 * 外观，与 `ButtonGroup`、`Tooltip`、`DropdownMenu` 同一个约定：
 * - `glass`（默认）：深色是玻璃——半透明底、背景模糊、内阴影（上沿亮线、下沿淡线、内辉光）加一层投影；
 *   浅色画出来与 `flat` 相同。
 * - `flat`：实色底、一圈极淡的细边加投影，没有高光。
 * 组件不判断平台：桌面端在 Windows / Linux 上把 `glass` 按 `flat` 画，见应用的 `styles.css`。
 * 状态只由图标颜色表达，外框不随状态变色。
 */
export type ToasterLook = "glass" | "flat";

export interface ToasterItemView {
	readonly actionLabel?: string;
	/** 图片地址，代替状态图标。 */
	readonly icon?: string;
	readonly id: string;
	/** 正文下的可点条目，点开不收起提示；带了它就不再显示状态图标。 */
	readonly links?: readonly IconLinkRow[];
	readonly message: string;
	readonly title?: string;
	readonly variant: ToasterVariant;
}

export interface ToasterViewProps {
	readonly closeTitle: string;
	readonly onAction: (id: string) => void;
	readonly onDismiss: (id: string) => void;
	readonly toasts: readonly ToasterItemView[];
	readonly look?: ToasterLook;
}

const STATUS_ICON: Record<ToasterVariant, string> = {
	info: "icon-[mdi--information-outline] text-sky-500",
	success: "icon-[mdi--check-circle-outline] text-emerald-500",
	warning: "icon-[mdi--alert-outline] text-amber-500",
	error: "icon-[mdi--alert-circle-outline] text-destructive",
};

const SURFACE_CLASS = [
	"pointer-events-auto flex items-start gap-2.5 rounded-xl bg-popover px-3.5 py-3 text-popover-foreground",
	"shadow-[0_0_0_1px_rgb(0_0_0/0.08),0_4px_12px_-4px_rgb(0_0_0/0.08),0_16px_40px_-12px_rgb(0_0_0/0.18)]",
].join(" ");

/** 深色才分得出两种外观，取值与下拉菜单一致。 */
const LOOK_CLASS: Record<ToasterLook, string> = {
	glass: [
		"dark:bg-[color-mix(in_srgb,var(--popover)_90%,transparent)] dark:backdrop-blur-xl dark:backdrop-saturate-150",
		"dark:shadow-[inset_0_1px_0_rgb(255_255_255/0.12),inset_0_-1px_0_rgb(255_255_255/0.05),inset_0_0_20px_rgb(255_255_255/0.03),0_6px_20px_rgb(0_0_0/0.4)]",
	].join(" "),
	flat: "dark:shadow-[0_0_0_1px_rgb(255_255_255/0.1),0_6px_20px_rgb(0_0_0/0.4)]",
};

export function ToasterView({ closeTitle, onAction, onDismiss, toasts, look = "glass" }: ToasterViewProps): JSX.Element {
	return (
		<div className="pointer-events-none fixed bottom-4 right-4 z-[200] flex w-[340px] flex-col gap-2">
			<AnimatePresence initial={false}>
				{toasts.map((toast) => (
					<motion.div
						key={toast.id}
						data-slot="toast"
						data-variant={look}
						layout
						initial={{ opacity: 0, y: 16, scale: 0.96 }}
						animate={{ opacity: 1, y: 0, scale: 1 }}
						exit={{ opacity: 0, x: 24, scale: 0.96 }}
						transition={{ duration: 0.18, ease: [0.22, 0.61, 0.36, 1] }}
						className={cn(SURFACE_CLASS, LOOK_CLASS[look])}
					>
						{toast.links ? null : toast.icon ? (
							<img src={toast.icon} alt="" draggable={false} className="mt-0.5 h-4 w-auto shrink-0 select-none" />
						) : (
							<span className={cn(STATUS_ICON[toast.variant], "mt-0.5 h-4 w-4 shrink-0")} />
						)}
						{/* 界面文字默认不可选；报错原文常要复制去查，这里放开。按钮在 styles.css 里另设不可选。 */}
						<div data-slot="toast-content" className="min-w-0 flex-1 select-text">
							{toast.title && (
								<div className="text-[13px] font-medium text-foreground">{toast.title}</div>
							)}
							{toast.message && (
								<div className="whitespace-pre-line break-words text-[12px] leading-[1.5] text-muted-foreground">
									{toast.message}
								</div>
							)}
							{toast.links && (
								<div className="-mr-6 -ml-2 mt-1 -mb-1">
									{toast.links.map((link) => (
										<IconLinkRowView key={link.id} row={link} />
									))}
								</div>
							)}
							{toast.actionLabel && (
								<button
									type="button"
									onClick={() => onAction(toast.id)}
									className="mt-1.5 text-[12px] font-medium text-primary transition-colors hover:text-primary/80"
								>
									{toast.actionLabel}
								</button>
							)}
						</div>
						<button
							type="button"
							onClick={() => onDismiss(toast.id)}
							className="shrink-0 text-muted-foreground/60 transition-colors hover:text-foreground"
							title={closeTitle}
						>
							<span className="icon-[mdi--close] h-3.5 w-3.5" />
						</button>
					</motion.div>
				))}
			</AnimatePresence>
		</div>
	);
}
