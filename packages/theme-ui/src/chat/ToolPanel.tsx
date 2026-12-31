import type { JSX } from "react";

/** 工具详情卡片（命令、编辑）共用的外观：大圆角的浅色面，靠一条细线分开头部与内容。 */
export const TOOL_PANEL_FRAME =
	"min-w-0 max-w-full overflow-hidden rounded-2xl bg-[color-mix(in_srgb,var(--foreground)_5%,var(--background))]";
export const TOOL_PANEL_HEADER =
	"flex min-h-10 min-w-0 items-center gap-2.5 border-b border-foreground/[0.07] py-2 pl-3.5 pr-2.5";
export const TOOL_PANEL_DIVIDER = "border-t border-foreground/[0.07]";

export interface ToolPanelIconProps {
	/** 图标的 class，例如 `icon-[mdi--console-line]`。 */
	readonly icon: string;
	readonly failed?: boolean;
}

/** 头部的方形图标：主题色，失败时变红。 */
export function ToolPanelIcon({ icon, failed = false }: ToolPanelIconProps): JSX.Element {
	return (
		<span
			aria-hidden="true"
			className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[4px] ${
				failed ? "bg-destructive text-background" : "bg-primary text-primary-foreground"
			}`}
		>
			<span className={`${icon} h-3.5 w-3.5`} />
		</span>
	);
}
