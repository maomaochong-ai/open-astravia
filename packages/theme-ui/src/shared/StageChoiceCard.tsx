import { cn } from "@astravia-org/ui/utils";
import type { ComponentProps, JSX } from "react";

export interface StageChoiceCardProps extends Omit<ComponentProps<"button">, "type" | "role"> {
	readonly selected: boolean;
	/** 键盘在别处（如搜索框）上下移动时停到的那一项，与悬停同色。 */
	readonly highlighted?: boolean;
	/**
	 * 列表框里的一项用 `option`（缺省），单选组里的一项用 `radio`；
	 * 选中状态随之写成 `aria-selected` 或 `aria-checked`。
	 */
	readonly role?: "option" | "radio";
}

/**
 * 舞台浮层里可选的一张卡：深一档的底色，选中时隔一圈底色描一道蓝边。
 *
 * 只管底色、圆角与选中描边——内容和排版由调用方经 `className` 与 children 决定。
 * 早先这里做成了「传 options 数组」的列表组件，结果调用方要改个图标或排版就得改宿主；
 * 舞台里的卡片形态差得很多（方向卡带头像、候选卡带流式光标），必须让调用方自己排。
 *
 * 描边画在卡片外侧 4px，放进滚动容器时容器要留出这圈余量（如 `p-1.5`），否则会被裁掉。
 */
export function StageChoiceCard({
	selected,
	highlighted = false,
	role = "option",
	className,
	...props
}: StageChoiceCardProps): JSX.Element {
	return (
		<button
			type="button"
			role={role}
			{...(role === "radio" ? { "aria-checked": selected } : { "aria-selected": selected })}
			className={cn(
				// 浅色下舞台背景与 card 几乎同亮，卡片要用深一档的 muted 才看得出轮廓。
				"rounded-xl bg-muted text-left outline-none transition-colors hover:bg-accent focus-visible:bg-accent disabled:pointer-events-none dark:bg-card",
				highlighted && "bg-accent dark:bg-accent",
				selected && "ring-2 ring-blue-500 ring-offset-2 ring-offset-background",
				className,
			)}
			{...props}
		/>
	);
}
