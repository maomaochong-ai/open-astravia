import * as React from "react";
import { type GlassSurfaceVariant, glassSurfaceClass } from "./glass-surface";
import { cn } from "./utils";

export type GlassButtonVariant = GlassSurfaceVariant;

export interface GlassButtonProps extends React.ComponentProps<"button"> {
	/** 图标节点，建议 16px。 */
	icon?: React.ReactNode;
	/** 文字右侧的附加图标，例如表示会展开菜单的下箭头。 */
	trailing?: React.ReactNode;
	/**
	 * 外观，与 `ButtonGroup` 同一个约定：
	 * - `glass`（默认）：深色是玻璃，浅色只留半透明底。
	 * - `flat`：深浅色都只留半透明底。
	 * - `ghost`：平时没有底，悬停 / 选中才有。
	 * 组件不判断平台：桌面端在 Windows / Linux 上把 `glass` 按 `flat` 画，见应用的 `styles.css`。
	 */
	variant?: GlassButtonVariant;
	/** 背景模糊，只对 `glass` 生效，默认开；贴在纯色背景上可关，省一层合成。 */
	blur?: boolean;
	/** 选中态（如对应页面已打开）：底色加深，并设 `aria-pressed`。 */
	active?: boolean;
}

/**
 * 单颗的玻璃按钮，外观同 `ButtonGroup`，只是浅色下底色更深一档。几个操作要连成一组时用 `ButtonGroup`，彼此独立时用它。
 * 有文字（`children`）时是胶囊，放不下就截断；只有图标时是 28px 正圆，须配 `title` 或 `aria-label`。
 * 菜单打开时（Radix 触发器的 `data-state="open"`）自动加深底色。
 */
export const GlassButton = React.forwardRef<HTMLButtonElement, GlassButtonProps>(function GlassButton(
	{ className, icon, trailing, variant = "glass", blur = true, active = false, type = "button", children, ...props },
	ref,
) {
	const hasLabel = children !== undefined && children !== null && children !== false;
	return (
		<button
			ref={ref}
			type={type}
			aria-pressed={active ? true : undefined}
			{...props}
			// 放在 props 之后：Radix 触发器会传入自己的 data-slot，覆盖掉的话平台样式就认不出这个按钮。
			data-slot="glass-button"
			data-variant={variant}
			data-active={active || undefined}
			className={cn(
				"relative inline-flex h-7 min-w-0 shrink-0 items-center justify-center gap-1.5 rounded-full text-[13px] font-medium whitespace-nowrap",
				"text-foreground transition-colors outline-none select-none active:translate-y-px",
				"focus-visible:ring-2 focus-visible:ring-ring/60 disabled:pointer-events-none disabled:opacity-40",
				glassSurfaceClass(variant, blur),
				// 浅色比按钮组深一档：它常贴在灰色侧边栏上，用按钮组的 6% 几乎看不出形状。
				variant !== "ghost" && "bg-foreground/[0.11]",
				"hover:bg-foreground/[0.15] dark:hover:bg-white/[0.13]",
				"data-[active]:bg-foreground/[0.18] dark:data-[active]:bg-white/[0.16]",
				"data-[state=open]:bg-foreground/[0.18] dark:data-[state=open]:bg-white/[0.16]",
				hasLabel ? "px-3" : "w-7",
				className,
			)}
		>
			{icon}
			{hasLabel ? <span className="min-w-0 truncate">{children}</span> : null}
			{trailing}
		</button>
	);
});
