import { useEffect, useState } from "react";
import type { JSX } from "react";
import type { ActiveExecution, OperationStep } from "./model";

interface CursorState {
	readonly key: string;
	readonly x: number;
	readonly y: number;
	readonly label: string;
	readonly click: boolean;
	readonly box?: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
}

const CLICK_KINDS = new Set(["click", "double", "pointer", "el_click"]);

function cursorStep(active: ActiveExecution | null): OperationStep | null {
	if (!active || active.target !== "own-window") return null;
	for (let index = active.steps.length - 1; index >= 0; index -= 1) {
		const step = active.steps[index];
		if (!step) continue;
		if (step.status !== "running" && step.status !== "done") continue;
		if (step.kind === "observe" || step.kind === "plan" || step.kind === "guide") continue;
		if (!step.point && !step.box) continue;
		return step;
	}
	return null;
}

function cursorPoint(step: OperationStep): { x: number; y: number } | null {
	if (step.point) return step.point;
	if (step.box) return { x: step.box.x + step.box.w / 2, y: step.box.y + step.box.h / 2 };
	return null;
}

/** Dart-style cursor drawn in the host window for own-window actions, matching the reference overlay. */
export function FarsightCursorOverlay({
	active,
	hidden = false,
}: {
	readonly active: ActiveExecution | null;
	readonly hidden?: boolean;
}): JSX.Element | null {
	const step = cursorStep(active);
	const stepKey = step ? `${active?.id ?? ""}:${step.id ?? step.text}:${step.status}:${step.point?.x ?? ""}:${step.point?.y ?? ""}` : null;
	const [cursor, setCursor] = useState<CursorState | null>(null);

	useEffect(() => {
		const dismiss = (): void => setCursor(null);
		window.addEventListener("astravia:farsight-overlay-dismiss", dismiss);
		return () => window.removeEventListener("astravia:farsight-overlay-dismiss", dismiss);
	}, []);

	useEffect(() => {
		if (hidden || !step || !stepKey) {
			// 步骤消失、执行被取消或用户关闭浮层后必须清掉本地悬浮指针，
			// 否则上一次的箭头会一直留在 Astravia 界面上挡住操作。
			setCursor(null);
			return;
		}
		const point = cursorPoint(step);
		if (!point) {
			setCursor(null);
			return;
		}
		const next: CursorState = {
			key: `${stepKey}:${Date.now()}`,
			x: point.x,
			y: point.y,
			label: step.text,
			click: Boolean(step.kind && CLICK_KINDS.has(step.kind)),
			...(step.box ? { box: step.box } : {}),
		};
		setCursor(next);
		// Keep the arrow visible briefly after the action so the user sees where it clicked;
		// while an action is running it stays until the step settles.
		const ttl = step.status === "running" ? 5000 : 1200;
		const timer = window.setTimeout(() => {
			setCursor((current) => (current?.key === next.key ? null : current));
		}, ttl);
		return () => window.clearTimeout(timer);
		// stepKey captures the meaningful changes of the selected step; no need to react to every store update.
		// biome-ignore lint/correctness/useExhaustiveDependencies: selected step identity is encoded in stepKey
	}, [hidden, stepKey]);

	if (!cursor) return null;
	const flipLabel = cursor.x > 68;
	return (
		<div data-farsight-cursor-overlay="" className="pointer-events-none fixed inset-0 z-[9998]" aria-hidden="true">
			{cursor.box ? (
				<div
					className="farsight-cursor-target absolute rounded-lg border-2"
					style={{
						left: `${cursor.box.x / 10}%`,
						top: `${cursor.box.y / 10}%`,
						width: `${Math.max(2, cursor.box.w) / 10}%`,
						height: `${Math.max(2, cursor.box.h) / 10}%`,
					}}
				/>
			) : null}
			<div
				data-farsight-cursor=""
				data-cursor-click={cursor.click ? "true" : undefined}
				className="farsight-cursor-anchor absolute"
				style={{ left: `${cursor.x / 10}%`, top: `${cursor.y / 10}%` }}
			>
				{cursor.click ? <span key={`ring-${cursor.key}`} className="farsight-cursor-ring" /> : null}
				<svg className="farsight-cursor-dart" viewBox="-26 -14 96 112" fill="none">
					<g transform="scale(1.09 1)">
						<polygon
							points="-5,1 -14,82 -11,83 6,64 20,58 34,57 53,62 49,52 0,0"
							fill="#ffffff"
							stroke="#ffffff"
							strokeWidth="22"
							strokeLinejoin="round"
						/>
						<polygon
							points="-5,1 -14,82 -11,83 6,64 20,58 34,57 53,62 49,52 0,0"
							fill="#0b0b0c"
							stroke="#0b0b0c"
							strokeWidth="3"
							strokeLinejoin="round"
						/>
					</g>
				</svg>
				<span className={`farsight-cursor-label ${flipLabel ? "is-left" : ""}`}>
					<span className="farsight-cursor-dot" />
					<span className="farsight-cursor-brand">千里眼</span>
					<span className="farsight-cursor-sep">·</span>
					<span className="farsight-cursor-text">{cursor.label}</span>
				</span>
			</div>
		</div>
	);
}
