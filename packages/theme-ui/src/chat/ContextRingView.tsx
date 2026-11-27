import { type JSX, useState } from "react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@astravia-org/ui/tooltip";

const SIZE = 16;
const STROKE = 3;
const RADIUS = (SIZE - STROKE) / 2;
/** 周长：用量模型按同一个口径算 dashoffset，所以它必须是对外契约。 */
export const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const SPIN_ARC = CIRCUMFERENCE * 0.25;

/**
 * 空着那段（轨道）的颜色与浓度。
 *
 * 不用 --secondary：它在多数主题里与输入栏底色只差几级，再乘 50% 铺上去等于没画，用户看不出
 * 圈里还剩多少。--muted-foreground 是各主题都保证与表面拉得开的文字级灰，取 35% 后深浅两套
 * 配色与全部内置主题都稳定落在 1.6~2.0:1——是一道看得见的槽，又压不过 --primary 画的进度弧。
 */
const TRACK_STROKE = "var(--muted-foreground, #888)";
const TRACK_OPACITY = 0.35;

export interface ContextRingViewProps {
	/** Progress 0–100; ignored while compacting. */
	percent: number;
	/** Precomputed dashoffset for progress arc. */
	offset: number;
	/** Progress arc stroke color. */
	color: string;
	isCompacting: boolean;
	tooltip: string;
	className?: string;
}

/**
 * 上下文用量环：一圈底色轨道 + 一段进度弧，悬停时在旁边给出精确用量。
 *
 * 提示走 Portal（见 `@astravia-org/ui/tooltip`）：这个环贴在输入栏右端，圈内绝对定位的提示
 * 既会被输入栏的圆角裁掉，也压不过右邻的活动面板，靠提 z-index 救不回来。挂出文档流后两端
 * 都不成立；只对齐到圈的右缘（`align="end"`），长文案往左伸，不去挤面板。
 */
export function ContextRingView({
	percent: _percent,
	offset,
	color,
	isCompacting,
	tooltip,
	className,
}: ContextRingViewProps): JSX.Element {
	// 悬停由 Radix 管理；这里只保留一份 state 供按住/拖拽时保持打开（无障碍聚焦同理）。
	const [open, setOpen] = useState(false);

	return (
		<TooltipProvider>
			<Tooltip open={open} onOpenChange={setOpen}>
				<TooltipTrigger asChild>
					<div
						className={`relative flex items-center cursor-default${className ? ` ${className}` : ""}`}
						data-context-ring
					>
						<svg
							width={SIZE}
							height={SIZE}
							className={isCompacting ? "" : "rotate-[-90deg]"}
							style={isCompacting ? { animation: "context-ring-spin 1s linear infinite" } : undefined}
						>
							<circle
								cx={SIZE / 2}
								cy={SIZE / 2}
								r={RADIUS}
								fill="none"
								stroke={TRACK_STROKE}
								strokeWidth={STROKE}
								opacity={TRACK_OPACITY}
							/>
							{isCompacting ? (
								<circle
									cx={SIZE / 2}
									cy={SIZE / 2}
									r={RADIUS}
									fill="none"
									stroke="#f59e0b"
									strokeWidth={STROKE}
									strokeDasharray={`${SPIN_ARC} ${CIRCUMFERENCE - SPIN_ARC}`}
									strokeLinecap="round"
								/>
							) : (
								<circle
									cx={SIZE / 2}
									cy={SIZE / 2}
									r={RADIUS}
									fill="none"
									stroke={color}
									strokeWidth={STROKE}
									strokeDasharray={CIRCUMFERENCE}
									strokeDashoffset={offset}
									strokeLinecap="round"
									style={{ transition: "stroke-dashoffset 0.4s ease, stroke 0.3s ease" }}
								/>
							)}
						</svg>
					</div>
				</TooltipTrigger>
				<TooltipContent side="top" align="end">
					{tooltip}
				</TooltipContent>
			</Tooltip>
		</TooltipProvider>
	);
}
