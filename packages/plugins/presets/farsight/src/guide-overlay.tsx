import { useSyncExternalStore } from "react";
import type { JSX } from "react";
import { getFarsightActivityStore } from "./activity-store";
import type { ActiveExecution, OperationStep } from "./model";

interface OverlayState {
	active: ActiveExecution | null;
	annotations: readonly OperationStep[];
	answer: string | null;
}

const EMPTY_OVERLAY: OverlayState = { active: null, annotations: [], answer: null };

function useOverlayState(): OverlayState {
	const store = getFarsightActivityStore();
	return useSyncExternalStore(
		(listener) => (store ? store.subscribe(listener) : () => undefined),
		() => store?.getState() ?? EMPTY_OVERLAY,
		() => EMPTY_OVERLAY,
	);
}

/** 0-1000 网格 → 视口百分比。 */
function percent(value: number): string {
	return `${Math.max(0, Math.min(100, value / 10))}%`;
}

function GuideLabel({ text, color }: { text: string; color: string }): JSX.Element {
	return (
		<span
			className="absolute top-full left-0 mt-1 max-w-[240px] truncate rounded-md border bg-[var(--card)] px-1.5 py-0.5 text-[11px] text-[var(--foreground)] shadow"
			style={{ borderColor: color }}
		>
			{text}
		</span>
	);
}

function StepBadge({ n, color }: { n: number; color: string }): JSX.Element {
	return (
		<span
			className="absolute -top-2.5 -left-2.5 flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-semibold text-white shadow"
			style={{ backgroundColor: color }}
		>
			{n}
		</span>
	);
}

function AnnotationMark({ step }: { step: OperationStep }): JSX.Element | null {
	const amber = step.guide === "target";
	const color = amber ? "#fbbf24" : "var(--primary)";
	const tint = amber ? "rgba(251,191,36,0.14)" : "color-mix(in srgb, var(--primary) 14%, transparent)";
	if (step.box) {
		const box = step.box;
		return (
			<div
				data-guide={step.guide ?? "box"}
				className="absolute rounded-lg"
				style={{
					left: percent(box.x),
					top: percent(box.y),
					width: percent(Math.max(2, box.w)),
					height: percent(Math.max(2, box.h)),
					border: `2px solid ${color}`,
					background: tint,
				}}
			>
				{step.stepNum !== undefined && <StepBadge n={step.stepNum} color={color} />}
				<GuideLabel text={step.text} color={color} />
			</div>
		);
	}
	if (step.point) {
		const point = step.point;
		return (
			<div
				data-guide={step.guide ?? "point"}
				className="absolute -translate-x-1/2 -translate-y-1/2"
				style={{ left: percent(point.x), top: percent(point.y) }}
			>
				<span
					className="block h-6 w-6 rounded-full border-2"
					style={{ borderColor: color, background: tint }}
				/>
				{step.stepNum !== undefined && <StepBadge n={step.stepNum} color={color} />}
				<GuideLabel text={step.text} color={color} />
			</div>
		);
	}
	return null;
}

/**
 * 屏幕标注层：Guide 模式保留引导点/框/步骤标注，Dry-run 待确认步骤高亮目标区域。
 * 不拦截鼠标事件，位于悬浮胶囊之下。
 */
export function FarsightGuideOverlay(): JSX.Element | null {
	const { active, annotations, answer } = useOverlayState();
	const targets =
		active && active.target === "own-window"
			? active.steps.filter((step) => step.guide === "target" && step.status === "confirm")
			: [];
	const items = [...annotations, ...targets];
	if (items.length === 0 && !answer) return null;
	return (
		<div
			data-farsight-guide-overlay=""
			className="pointer-events-none fixed inset-0 z-[9998]"
		>
			{answer && (
				<div
					data-guide="answer"
					className="absolute top-6 left-1/2 max-w-[520px] -translate-x-1/2 rounded-xl border border-[var(--border)] bg-[var(--card)]/95 px-4 py-2.5 text-[13px] leading-6 text-[var(--foreground)] shadow-lg backdrop-blur"
				>
					{answer}
				</div>
			)}
			{items.map((step, index) => (
				<AnnotationMark key={step.id ?? `${step.text}-${index}`} step={step} />
			))}
		</div>
	);
}
