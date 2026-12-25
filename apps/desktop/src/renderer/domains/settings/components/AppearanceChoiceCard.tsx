import { cn } from "@shared/lib/utils";
import type { CSSProperties, MouseEvent, ReactNode } from "react";

/** 外观选项卡：16:9 预览在上、名字在下。主题颜色、背景、纹理与装饰件的舞台共用，几处看起来才是同一类选择。 */
export function AppearanceChoiceCard({
	active,
	children,
	hint,
	label,
	onClick,
	previewStyle,
	title,
}: {
	active: boolean;
	children: ReactNode;
	/** 名字下面的一行小字。 */
	hint?: string;
	label: string;
	onClick: (event: MouseEvent<HTMLButtonElement>) => void;
	previewStyle?: CSSProperties;
	/** 悬停说明。 */
	title?: string;
}): JSX.Element {
	return (
		<button
			type="button"
			aria-pressed={active}
			title={title}
			onClick={onClick}
			className="group flex flex-col items-stretch gap-2 text-left [contain:layout_style]"
		>
			<div
				className={cn(
					// 选中描边隔一圈底色描一道 ring 环（ring-ring token），不跟随正在挑选的主题色；悬停只做轻微变暗。
					"relative aspect-[16/9] w-full overflow-hidden rounded-lg border border-border/60 bg-card transition-[border-color,opacity] [contain:layout_style_paint] group-hover:opacity-90",
					active ? "ring-1 ring-ring ring-offset-2 ring-offset-background" : "",
				)}
				style={previewStyle}
			>
				{children}
			</div>
			<span className={cn("text-[12px] transition-colors", active ? "font-medium text-foreground" : "text-muted-foreground")}>
				{label}
				{hint && <span className="block truncate text-[11px] font-normal text-muted-foreground">{hint}</span>}
			</span>
		</button>
	);
}
