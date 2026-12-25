import { useMemo } from "react";
import { useTranslation } from "@astravia-org/plugin-sdk";
import type { RemakeShot } from "../remake/remake-plan";
import { speechUnits } from "../remake/remake-plan";

const CURVE_W = 960;
const CURVE_H = 172;
const CURVE_TOP = 38;
const CURVE_BASE = 128;

const STAGE_KEYS = ["hook", "setup", "escalation", "twist", "climax", "cliffhanger", "resolution"] as const;

/** Deterministic stage key for shot `index` of `total`. */
export function stageKeyFor(index: number, total: number): (typeof STAGE_KEYS)[number] {
	if (total <= 1) return "hook";
	if (index === 0) return "hook";
	if (index === total - 1) return "cliffhanger";
	const middle = ["setup", "escalation", "twist", "climax"] as const;
	return middle[Math.min(middle.length - 1, index - 1)] ?? "setup";
}

/** Derive a 20–100 tension score from deterministic shot facts (duration, dialogue volume, stage). */
export function tensionScoreFor(shot: RemakeShot, index: number, total: number): number {
	const stage = stageKeyFor(index, total);
	const stageBase: Record<(typeof STAGE_KEYS)[number], number> = {
		hook: 72,
		setup: 44,
		escalation: 62,
		twist: 82,
		climax: 94,
		cliffhanger: 88,
		resolution: 54,
	};
	const lineUnits = shot.lines.reduce((sum, line) => sum + speechUnits(line.text), 0);
	const dialogueBoost = Math.min(16, lineUnits * 0.25);
	const paceBoost = Math.min(8, shot.durationSec <= 6 ? 8 : 0);
	return Math.round(Math.min(100, Math.max(20, stageBase[stage] + dialogueBoost + paceBoost)));
}

function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}

/** SVG tension curve; click (or keyboard-activate) a wave point to focus the matching shot card. */
export function RemakeTensionCurve({
	shots,
	activeShotIdx,
	onSelectShot,
}: {
	shots: readonly RemakeShot[];
	activeShotIdx: number | null;
	onSelectShot: (index: number) => void;
}) {
	const { t } = useTranslation();
	const { points, lineD, areaD, columnW } = useMemo(() => {
		const padX = 48;
		const count = Math.max(1, shots.length);
		const pts = shots.map((shot, idx) => {
			const score = clamp(tensionScoreFor(shot, idx, shots.length), 20, 100);
			const x = count === 1 ? CURVE_W / 2 : padX + (idx * (CURVE_W - padX * 2)) / (count - 1);
			const y = CURVE_BASE - ((score - 15) / 85) * (CURVE_BASE - CURVE_TOP);
			return { x, y, shot, idx, stage: stageKeyFor(idx, shots.length) };
		});
		if (!pts.length) return { points: pts, lineD: "", areaD: "", columnW: 0 };
		let d = `M ${pts[0]!.x} ${pts[0]!.y}`;
		for (let i = 0; i < pts.length - 1; i += 1) {
			const mid = (pts[i]!.x + pts[i + 1]!.x) / 2;
			d += ` C ${mid} ${pts[i]!.y}, ${mid} ${pts[i + 1]!.y}, ${pts[i + 1]!.x} ${pts[i + 1]!.y}`;
		}
		return {
			points: pts,
			lineD: d,
			areaD: `${d} L ${pts[pts.length - 1]!.x} ${CURVE_BASE} L ${pts[0]!.x} ${CURVE_BASE} Z`,
			columnW: count === 1 ? CURVE_W - padX * 2 : (CURVE_W - padX * 2) / (count - 1),
		};
	}, [shots]);

	if (!shots.length) return null;

	return (
		<svg
			className="rmk-curve"
			viewBox={`0 0 ${CURVE_W} ${CURVE_H}`}
			role="group"
			aria-label={t("studio.remake.ws.curveAria")}
			data-testid="remake-ws-curve"
		>
			<defs>
				<linearGradient id="rmk-curve-wash" x1="0" y1="0" x2="0" y2="1">
					<stop className="rmk-curve-wash-top" offset="0%" />
					<stop className="rmk-curve-wash-bottom" offset="100%" />
				</linearGradient>
			</defs>
			<line className="rmk-curve-base" x1={0} y1={CURVE_BASE} x2={CURVE_W} y2={CURVE_BASE} />
			{areaD ? <path d={areaD} fill="url(#rmk-curve-wash)" /> : null}
			{lineD ? <path className="rmk-curve-line" d={lineD} /> : null}
			{points.map((pt) => {
				const active = activeShotIdx === pt.idx;
				const label = `S${String(pt.shot.index ?? pt.idx + 1).padStart(2, "0")}`;
				return (
					<g
						key={`${pt.shot.index ?? pt.idx}`}
						className="rmk-curve-point"
						data-active={active}
						role="button"
						tabIndex={0}
						aria-label={t("studio.remake.ws.curvePointAria", { label, title: pt.shot.title })}
						aria-pressed={active}
						onClick={() => onSelectShot(pt.idx)}
						onKeyDown={(event) => {
							if (event.key === "Enter" || event.key === " ") {
								event.preventDefault();
								onSelectShot(pt.idx);
							}
						}}
						data-testid={`remake-curve-point-${pt.idx}`}
					>
						<rect
							className="rmk-curve-hit"
							x={pt.x - columnW / 2}
							y={0}
							width={columnW}
							height={CURVE_H}
						/>
						<line className="rmk-curve-stem" x1={pt.x} y1={pt.y} x2={pt.x} y2={CURVE_BASE} />
						{active ? <circle className="rmk-curve-halo" cx={pt.x} cy={pt.y} r={11} /> : null}
						<circle className="rmk-curve-dot" cx={pt.x} cy={pt.y} r={active ? 5 : 3.5} />
						<text className="rmk-curve-stage" x={pt.x} y={pt.y - 14} textAnchor="middle">
							{t(`studio.remake.ws.stage.${pt.stage}`)}
						</text>
						<text className="rmk-curve-index" x={pt.x} y={CURVE_BASE + 22} textAnchor="middle">
							{label}
						</text>
					</g>
				);
			})}
		</svg>
	);
}
