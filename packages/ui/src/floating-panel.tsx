import * as React from "react";
import type { ButtonGroupVariant } from "./button-group";
import { cn } from "./utils";

/** 外观约定见 `DropdownMenuVariant`：菜单与这里的浮动面板是同一块面。 */
export type FloatingPanelVariant = Extract<ButtonGroupVariant, "glass" | "flat">;

/** 圆角与内边距成套：外 12px − 内边距 4px = 菜单项 8px。 */
export const FLOATING_PANEL_CLASS = [
	"rounded-xl bg-popover text-popover-foreground",
	"shadow-[0_0_0_1px_rgb(0_0_0/0.08),0_4px_12px_-4px_rgb(0_0_0/0.08),0_16px_40px_-12px_rgb(0_0_0/0.18)]",
].join(" ");

/** 深色才分得出两种外观。`--menu-item-sheen` 是高亮项的上沿亮线，只有玻璃给值。 */
export const FLOATING_PANEL_VARIANT_CLASS: Record<FloatingPanelVariant, string> = {
	glass: [
		"dark:bg-[color-mix(in_srgb,var(--popover)_90%,transparent)] dark:backdrop-blur-xl dark:backdrop-saturate-150",
		"dark:shadow-[inset_0_1px_0_rgb(255_255_255/0.12),inset_0_-1px_0_rgb(255_255_255/0.05),inset_0_0_20px_rgb(255_255_255/0.03),0_6px_20px_rgb(0_0_0/0.4)]",
		"dark:[--menu-item-sheen:inset_0_1px_0_rgb(255_255_255/0.1)]",
	].join(" "),
	flat: "dark:shadow-[0_0_0_1px_rgb(255_255_255/0.1),0_6px_20px_rgb(0_0_0/0.4)]",
};

/**
 * 与 `DropdownMenu` 同一块面、但由调用方自己定位的浮动面板，例如选区旁的操作条、可以拖动的小窗。
 * 只管外观与出现动画；语义（`role`）、焦点和关闭由调用方负责。
 * 出现动画占用 `transform`，定位请写 `translate`。
 */
export function FloatingPanel({
	variant = "glass",
	className,
	...props
}: React.ComponentProps<"div"> & {
	/** 外观：`glass` 玻璃（默认，浅色下是扁平）或 `flat` 扁平。 */
	variant?: FloatingPanelVariant;
}) {
	return (
		<div
			data-slot="floating-panel"
			data-variant={variant}
			className={cn(
				FLOATING_PANEL_CLASS,
				FLOATING_PANEL_VARIANT_CLASS[variant],
				// `duration-100` 也会设置过渡时长，而过渡默认作用于所有属性：不关掉的话，写入位置会从左上角滑过来，拖动也会滞后。
				"no-drag z-50 outline-hidden transition-none duration-100 animate-in fade-in-0 zoom-in-95",
				className,
			)}
			{...props}
		/>
	);
}

/** 浮动面板里的按钮，尺寸与悬停效果同菜单项。 */
export function FloatingPanelButton({ className, type = "button", ...props }: React.ComponentProps<"button">) {
	return (
		<button
			data-slot="floating-panel-button"
			type={type}
			className={cn(
				"flex min-h-7 cursor-default select-none items-center gap-1.5 rounded-lg px-2 py-1 text-[13px] whitespace-nowrap outline-hidden transition-colors",
				"hover:bg-foreground/[0.06] hover:[box-shadow:var(--menu-item-sheen,none)] focus-visible:bg-foreground/[0.06] dark:hover:bg-foreground/10 dark:focus-visible:bg-foreground/10",
				"disabled:pointer-events-none disabled:opacity-50",
				className,
			)}
			{...props}
		/>
	);
}
