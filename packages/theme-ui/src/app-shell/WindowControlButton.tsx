import { forwardRef, type JSX } from "react";
import type { WindowControlButtonProps, WindowControlKind } from "@astravia-org/theme-sdk/app-shell";
import { ButtonGroupItem } from "@astravia-org/ui/button-group";
import { cn } from "@astravia-org/ui/utils";

/** 与界面其余图标同为 Solar 线性；形状沿用 Windows 的约定：横线、方框、叠放的两个方框、叉。 */
const WINDOW_CONTROL_ICONS: Record<WindowControlKind, string> = {
	close: "icon-[solar--close-linear]",
	maximize: "icon-[solar--stop-linear]",
	minimize: "icon-[solar--minus-linear]",
	restore: "icon-[solar--copy-linear]",
};

/**
 * 方框类图标（最大化、还原）几乎占满图标框，同尺寸下看着比横线和叉大一圈，视觉上缩小一档；
 * 按钮本身尺寸不变，点击区域不受影响。
 */
const WINDOW_CONTROL_ICON_SIZE: Record<WindowControlKind, string> = {
	close: "size-3.5",
	maximize: "size-3",
	minimize: "size-3.5",
	restore: "size-3",
};

/** 与页头按钮组的项同一个按钮，只有关闭在悬停时换成红底白色图标。 */
export const WindowControlButton = forwardRef<HTMLButtonElement, WindowControlButtonProps>(
	function WindowControlButton({ className, control, iconClassName, onClick, ...props }, ref): JSX.Element {
		return (
			<ButtonGroupItem
				ref={ref}
				onClick={(event) => {
					onClick?.(event);
					if (!event.defaultPrevented) control.action();
				}}
				title={control.label}
				aria-label={control.label}
				className={cn(control.kind === "close" && "hover:bg-destructive hover:text-white", className)}
				icon={
					<span
						className={cn(
							WINDOW_CONTROL_ICONS[control.kind],
							WINDOW_CONTROL_ICON_SIZE[control.kind],
							iconClassName,
						)}
					/>
				}
				{...props}
			/>
		);
	},
);
