import { cn } from "./utils";

/** 见 `ButtonGroup` 顶部的外观说明；`GlassButton` 用同一套。 */
export type GlassSurfaceVariant = "glass" | "flat" | "ghost";

/** 按钮组与玻璃按钮共用的底：两者并排时必须是同一块材质，所以只在这里定义。 */
export function glassSurfaceClass(variant: GlassSurfaceVariant, blur: boolean): string {
	return cn(
		"shadow-none",
		variant !== "ghost" && "bg-foreground/[0.06] dark:bg-white/[0.08]",
		variant === "glass" &&
			"dark:shadow-[inset_0_1px_0_rgb(255_255_255/0.12),inset_0_-1px_0_rgb(255_255_255/0.05),inset_0_0_20px_rgb(255_255_255/0.03),0_8px_32px_rgb(0_0_0/0.18)]",
		variant === "glass" && blur && "backdrop-blur-md backdrop-saturate-150",
	);
}
