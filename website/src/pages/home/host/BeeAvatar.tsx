import type { CSSProperties } from "react";
import { PixelBee, type BeeState } from "./swarm/PixelBee";

/** 宿主同款像素蜜蜂头像：彩色蜂巢格底 + 像素蜜蜂（可处于工作、排队、暂停等状态）。 */
export function BeeAvatar({
	color,
	size = 20,
	state,
	kind = "worker",
	className,
}: {
	color: string;
	size?: number;
	state?: BeeState;
	kind?: "queen" | "worker";
	className?: string;
}) {
	return (
		<span
			className={className ? `host-avatar host-avatar--bee ${className}` : "host-avatar host-avatar--bee"}
			style={
				{
					width: size,
					height: size,
					"--av": color,
					background: `color-mix(in srgb, ${color} 24%, var(--host-panel))`,
				} as CSSProperties
			}
			aria-hidden="true"
		>
			<PixelBee kind={kind} color={color} state={state} size={Math.round(size * 0.92)} />
		</span>
	);
}
