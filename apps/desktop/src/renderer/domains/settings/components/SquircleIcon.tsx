import { cn } from "@shared/lib/utils";

/** 超椭圆（n=5）轮廓，与系统应用图标的形状一致；坐标是 0–100 的百分比。 */
const SQUIRCLE_POINTS = Array.from({ length: 72 }, (_, i) => {
	const t = (i / 72) * Math.PI * 2;
	const c = Math.cos(t);
	const s = Math.sin(t);
	const x = 50 + 50 * Math.sign(c) * Math.abs(c) ** (2 / 5);
	const y = 50 + 50 * Math.sign(s) * Math.abs(s) ** (2 / 5);
	return [x.toFixed(2), y.toFixed(2)] as const;
});

/** 图片本身是满铺方形，用 clip-path 裁。 */
const SQUIRCLE_CLIP = `polygon(${SQUIRCLE_POINTS.map(([x, y]) => `${x}% ${y}%`).join(",")})`;
const SQUIRCLE_OUTLINE = SQUIRCLE_POINTS.map(([x, y]) => `${x},${y}`).join(" ");

export function SquircleIcon({ className, src }: { className?: string; src: string }): JSX.Element {
	return (
		<img
			alt=""
			className={cn("pointer-events-none select-none object-cover", className)}
			draggable={false}
			src={src}
			style={{ clipPath: SQUIRCLE_CLIP }}
		/>
	);
}

/** 选中描边：沿图标轮廓外扩一圈。用 SVG 画而不是叠底色，缝隙才能透出浮层的毛玻璃底。 */
export function SquircleRing(): JSX.Element {
	return (
		<svg
			aria-hidden="true"
			viewBox="0 0 100 100"
			className="pointer-events-none absolute -inset-[7px] h-[calc(100%+14px)] w-[calc(100%+14px)] overflow-visible text-blue-500"
		>
			<polygon
				points={SQUIRCLE_OUTLINE}
				fill="none"
				stroke="currentColor"
				strokeWidth={4}
				strokeLinejoin="round"
				vectorEffect="non-scaling-stroke"
			/>
		</svg>
	);
}
