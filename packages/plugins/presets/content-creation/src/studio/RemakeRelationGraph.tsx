import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useTranslation } from "@astravia-org/plugin-sdk";
import type { RemakeCharacter } from "../remake/remake-plan";
import { Button } from "../interactive/ig-ui";
import { RiArrowRightLine, RiRefreshLine } from "../interactive/ig-icons";

export interface RemakeRelation {
	readonly a: string;
	readonly b: string;
	readonly count: number;
	readonly lines: readonly string[];
}

interface Point {
	readonly x: number;
	readonly y: number;
}

const GRAPH_W = 640;
const NODE_W = 176;
const NODE_H = 64;
const AVATAR_R = 20;
const AVATAR_CX = -NODE_W / 2 + 32;
const NODE_TEXT_X = AVATAR_CX + AVATAR_R + 12;

function graphHeight(count: number): number {
	return Math.max(240, 120 + count * 36);
}

function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}

function defaultLayout(characters: readonly RemakeCharacter[]): Map<string, Point> {
	const coords = new Map<string, Point>();
	const count = characters.length;
	const midY = graphHeight(count) / 2;
	characters.forEach((character, index) => {
		const angle =
			count <= 1 ? -Math.PI / 2 : -Math.PI / 2 + (index / count) * Math.PI * 2;
		const rx = Math.min(220, 90 + count * 16);
		const ry = Math.min(80, 48 + count * 8);
		coords.set(character.id, {
			x: GRAPH_W / 2 + Math.cos(angle) * rx,
			y: midY + Math.sin(angle) * ry,
		});
	});
	return coords;
}

function cubicPoint(p0: Point, c1: Point, c2: Point, p3: Point, t: number): Point {
	const u = 1 - t;
	const x =
		u * u * u * p0.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * p3.x;
	const y =
		u * u * u * p0.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * p3.y;
	return { x, y };
}

function clampText(text: string, max: number): string {
	return text.length > max ? `${text.slice(0, Math.max(0, max - 1))}…` : text;
}

/** A clickable, draggable relationship graph card: SVG card nodes, arrowed edges and an inspector. */
export function RemakeRelationGraph({
	characters,
	relations,
	selectedCharId,
	onSelectChar,
}: {
	characters: readonly RemakeCharacter[];
	relations: readonly RemakeRelation[];
	selectedCharId: string | null;
	onSelectChar: (id: string | null) => void;
}) {
	const { t } = useTranslation();
	const svgRef = useRef<SVGSVGElement>(null);
	const dragRef = useRef<{ id: string; startX: number; startY: number; offsetX: number; offsetY: number; moved: boolean } | null>(
		null,
	);
	// Suppresses the click that follows a drag so dragging never toggles selection.
	const suppressClickRef = useRef(false);
	const [hoveredCharId, setHoveredCharId] = useState<string | null>(null);
	const [selectedRelIdx, setSelectedRelIdx] = useState<number | null>(null);
	const [hoveredRelIdx, setHoveredRelIdx] = useState<number | null>(null);
	const [overrides, setOverrides] = useState<Record<string, Point>>({});
	const [draggingId, setDraggingId] = useState<string | null>(null);
	const graphH = graphHeight(characters.length);

	const positions = useMemo(() => {
		const coords = defaultLayout(characters);
		for (const [id, point] of Object.entries(overrides)) {
			if (coords.has(id)) coords.set(id, point);
		}
		return coords;
	}, [characters, overrides]);

	const edges = useMemo(() => {
		const pairTotals = new Map<string, number>();
		for (const rel of relations) {
			const key = [rel.a, rel.b].sort().join("::");
			pairTotals.set(key, (pairTotals.get(key) ?? 0) + 1);
		}
		const pairSeen = new Map<string, number>();
		return relations.map((rel, index) => {
			const from = positions.get(rel.a);
			const to = positions.get(rel.b);
			if (!from || !to || rel.a === rel.b) return null;
			const key = [rel.a, rel.b].sort().join("::");
			const total = pairTotals.get(key) ?? 1;
			const seen = pairSeen.get(key) ?? 0;
			pairSeen.set(key, seen + 1);
			const shift = total > 1 ? (seen - (total - 1) / 2) * 22 : 0;
			const dx = to.x - from.x;
			const dy = to.y - from.y;
			const len = Math.hypot(dx, dy) || 1;
			const nx = -dy / len;
			const ny = dx / len;
			const midX = (from.x + to.x) / 2 + nx * shift;
			const midY = (from.y + to.y) / 2 + ny * shift;
			const c1: Point = { x: from.x + dx * 0.33 + nx * shift, y: from.y + dy * 0.33 + ny * shift };
			const c2: Point = { x: from.x + dx * 0.66 + nx * shift, y: from.y + dy * 0.66 + ny * shift };
			const p0: Point = from;
			const p3: Point = to;
			const labelText = t("studio.remake.ws.relationLabel", { count: rel.count });
			const labelW = Math.max(52, labelText.length * 11 + 22);
			const labelAt = cubicPoint(p0, c1, c2, p3, 0.5) ?? { x: midX, y: midY };
			return {
				index,
				rel,
				labelText,
				labelW,
				labelAt,
				d: `M ${p0.x} ${p0.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${p3.x} ${p3.y}`,
			};
		});
	}, [relations, positions, t]);

	const focusRel = hoveredRelIdx !== null
		? (relations[hoveredRelIdx] ?? null)
		: selectedRelIdx !== null
			? (relations[selectedRelIdx] ?? null)
			: null;
	const focusChar = hoveredCharId
		? (characters.find((c) => c.id === hoveredCharId) ?? null)
		: selectedCharId
			? (characters.find((c) => c.id === selectedCharId) ?? null)
			: null;
	const nameOf = (id: string) => characters.find((c) => c.id === id)?.name || id;

	const isEdgeActive = (rel: RemakeRelation, index: number): boolean => {
		if (focusRel) return selectedRelIdx === index || hoveredRelIdx === index;
		if (focusChar) return rel.a === focusChar.id || rel.b === focusChar.id;
		return false;
	};
	const isNodeRelated = (id: string): boolean => {
		if (!focusRel && !focusChar) return true;
		if (focusRel) return focusRel.a === id || focusRel.b === id;
		if (focusChar) {
			if (focusChar.id === id) return true;
			return relations.some(
				(r) => (r.a === focusChar.id && r.b === id) || (r.b === focusChar.id && r.a === id),
			);
		}
		return true;
	};

	const selectChar = (id: string) => {
		setSelectedRelIdx(null);
		onSelectChar(selectedCharId === id ? null : id);
	};
	const selectRel = (index: number) => {
		onSelectChar(null);
		setSelectedRelIdx((prev) => (prev === index ? null : index));
	};

	const toSvgPoint = (clientX: number, clientY: number): Point | null => {
		const matrix = svgRef.current?.getScreenCTM?.();
		if (!matrix || typeof DOMPoint === "undefined") return null;
		const pt = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
		return { x: pt.x, y: pt.y };
	};
	const onNodePointerDown = (event: ReactPointerEvent<SVGGElement>, id: string) => {
		if (event.button !== 0) return;
		const pt = toSvgPoint(event.clientX, event.clientY);
		const pos = positions.get(id);
		if (!pt || !pos) return;
		dragRef.current = {
			id,
			startX: pt.x,
			startY: pt.y,
			offsetX: pt.x - pos.x,
			offsetY: pt.y - pos.y,
			moved: false,
		};
		event.currentTarget.setPointerCapture?.(event.pointerId);
	};
	const onNodePointerMove = (event: ReactPointerEvent<SVGGElement>) => {
		const drag = dragRef.current;
		if (!drag) return;
		const pt = toSvgPoint(event.clientX, event.clientY);
		if (!pt) return;
		if (!drag.moved && Math.hypot(pt.x - drag.startX, pt.y - drag.startY) < 4) return;
		if (!drag.moved) {
			drag.moved = true;
			setDraggingId(drag.id);
		}
		const next = {
			x: clamp(pt.x - drag.offsetX, NODE_W / 2 + 8, GRAPH_W - NODE_W / 2 - 8),
			y: clamp(pt.y - drag.offsetY, NODE_H / 2 + 8, graphH - NODE_H / 2 - 8),
		};
		setOverrides((prev) => ({ ...prev, [drag.id]: next }));
	};
	const onNodePointerEnd = (
		event: ReactPointerEvent<SVGGElement>,
		id: string,
		cancelled: boolean,
	) => {
		const drag = dragRef.current;
		dragRef.current = null;
		setDraggingId(null);
		if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
			event.currentTarget.releasePointerCapture(event.pointerId);
		}
		if (drag?.moved && !cancelled) suppressClickRef.current = true;
	};

	const hasCustomLayout = Object.keys(overrides).length > 0;
	const factCount = (id: string) => relations.filter((r) => r.a === id || r.b === id).length;
	const keyLines = (id: string): readonly string[] => {
		const lines: string[] = [];
		for (const rel of relations) {
			if (rel.a === id || rel.b === id) lines.push(...rel.lines);
		}
		return lines.slice(0, 3);
	};

	useEffect(() => {
		setSelectedRelIdx(null);
	}, [characters]);

	return (
		<div className="rmk-graph" data-testid="remake-ws-graph-card">
			{hasCustomLayout ? (
				<div className="rmk-graph-tools">
					<Button
						type="button"
						variant="secondary"
						size="sm"
						icon={<RiRefreshLine size={12} />}
						onClick={() => setOverrides({})}
						data-testid="remake-graph-reset"
					>
						{t("studio.remake.ws.resetLayout")}
					</Button>
				</div>
			) : null}
			<svg
				ref={svgRef}
				className="rmk-ws-graph rmk-graph-svg"
				viewBox={`0 0 ${GRAPH_W} ${graphH}`}
				role="group"
				aria-label={t("studio.remake.ws.relationsAria")}
				data-dragging={draggingId !== null}
			>
				<defs>
					{(['idle', 'active'] as const).map((tone) => (
						<marker
							key={tone}
							id={`rmk-arrow-${tone}`}
							viewBox="0 0 10 10"
							refX="9"
							refY="5"
							markerWidth="8"
							markerHeight="8"
							markerUnits="userSpaceOnUse"
							orient="auto"
						>
							<path className={`rmk-graph-arrow rmk-graph-arrow-${tone}`} d="M 2 1.5 L 9 5 L 2 8.5" />
						</marker>
					))}
				</defs>
				<rect
					className="rmk-graph-backdrop"
					width={GRAPH_W}
					height={graphH}
					onClick={() => {
						setSelectedRelIdx(null);
						onSelectChar(null);
					}}
				/>
				{edges.map((edge) => {
					if (!edge) return null;
					const active = isEdgeActive(edge.rel, edge.index);
					return (
						<g
							key={`edge-${edge.index}`}
							className="rmk-ws-graph-edge rmk-graph-edge"
							data-active={active}
							data-dimmed={Boolean(focusRel || focusChar) && !active}
							onPointerEnter={() => setHoveredRelIdx(edge.index)}
							onPointerLeave={() => setHoveredRelIdx(null)}
							onClick={() => selectRel(edge.index)}
						>
							<path className="rmk-graph-edge-hit" d={edge.d} />
							<path
								className="rmk-graph-edge-path"
								d={edge.d}
								markerEnd={`url(#rmk-arrow-${active ? "active" : "idle"})`}
							/>
						</g>
					);
				})}
				{edges.map((edge) => {
					if (!edge) return null;
					const active = isEdgeActive(edge.rel, edge.index);
					return (
						<g
							key={`label-${edge.index}`}
							className="rmk-graph-label"
							transform={`translate(${edge.labelAt.x} ${edge.labelAt.y})`}
							data-active={active}
							data-dimmed={Boolean(focusRel || focusChar) && !active}
							role="button"
							tabIndex={0}
							aria-label={t("studio.remake.ws.relationLabelAria", {
								from: nameOf(edge.rel.a),
								to: nameOf(edge.rel.b),
								count: edge.rel.count,
							})}
							aria-pressed={selectedRelIdx === edge.index}
							onPointerEnter={() => setHoveredRelIdx(edge.index)}
							onPointerLeave={() => setHoveredRelIdx(null)}
							onClick={() => selectRel(edge.index)}
							onKeyDown={(event) => {
								if (event.key === "Enter" || event.key === " ") {
									event.preventDefault();
									selectRel(edge.index);
								}
							}}
						>
							<rect
								className="rmk-graph-label-pill"
								x={-edge.labelW / 2}
								y={-10.5}
								width={edge.labelW}
								height={21}
								rx={10.5}
							/>
							<text className="rmk-graph-label-text" textAnchor="middle" dy="0.36em">
								{edge.labelText}
							</text>
						</g>
					);
				})}
				{characters.map((character, index) => {
					const pos = positions.get(character.id);
					if (!pos) return null;
					const active =
						focusChar?.id === character.id ||
						Boolean(focusRel && (focusRel.a === character.id || focusRel.b === character.id));
					return (
						<g
							key={character.id}
							className="rmk-graph-node"
							transform={`translate(${pos.x} ${pos.y})`}
							data-selected={selectedCharId === character.id}
							data-active={active}
							data-dimmed={!isNodeRelated(character.id)}
							data-lead={index === 0}
							role="button"
							tabIndex={0}
							aria-label={t("studio.remake.ws.nodeAria", {
								name: character.name,
								role: character.role ?? "",
							})}
							aria-pressed={selectedCharId === character.id}
							onPointerEnter={() => setHoveredCharId(character.id)}
							onPointerLeave={() => setHoveredCharId(null)}
							onPointerDown={(event) => onNodePointerDown(event, character.id)}
							onPointerMove={onNodePointerMove}
							onPointerUp={(event) => onNodePointerEnd(event, character.id, false)}
							onPointerCancel={(event) => onNodePointerEnd(event, character.id, true)}
							onClick={() => {
								if (suppressClickRef.current) {
									suppressClickRef.current = false;
									return;
								}
								selectChar(character.id);
							}}
							onKeyDown={(event) => {
								if (event.key === "Enter" || event.key === " ") {
									event.preventDefault();
									selectChar(character.id);
								}
							}}
						>
							<rect
								className="rmk-graph-node-card"
								x={-NODE_W / 2}
								y={-NODE_H / 2}
								width={NODE_W}
								height={NODE_H}
								rx={14}
							/>
							{character.photoUrl ? (
								<image
									href={character.photoUrl}
									x={AVATAR_CX - AVATAR_R}
									y={-AVATAR_R}
									width={AVATAR_R * 2}
									height={AVATAR_R * 2}
									preserveAspectRatio="xMidYMid slice"
								/>
							) : (
								<>
									<circle className="rmk-graph-avatar" cx={AVATAR_CX} cy={0} r={AVATAR_R} />
									<text
										className="rmk-graph-avatar-text"
										x={AVATAR_CX}
										textAnchor="middle"
										dy="0.36em"
									>
										{character.name.trim().slice(0, 1)}
									</text>
								</>
							)}
							<circle className="rmk-graph-avatar-ring" cx={AVATAR_CX} cy={0} r={AVATAR_R} />
							<text className="rmk-graph-node-name" x={NODE_TEXT_X} y={-10}>
								{clampText(character.name, 9)}
							</text>
							<text className="rmk-graph-node-role" x={NODE_TEXT_X} y={7}>
								{clampText(character.role ?? t("studio.remake.ws.noRole"), 11)}
							</text>
							<text className="rmk-graph-node-note" x={NODE_TEXT_X} y={23}>
								{clampText(t("studio.remake.ws.relationCount", { count: factCount(character.id) }), 11)}
							</text>
						</g>
					);
				})}
			</svg>

			<div className="rmk-graph-inspector" aria-live="polite">
				{focusRel ? (
					<>
						<div className="rmk-graph-inspector-id">
							<span className="rmk-graph-inspector-name">
								{nameOf(focusRel.a)}
								<RiArrowRightLine size={13} />
								{nameOf(focusRel.b)}
							</span>
							<span className="rmk-graph-inspector-role">
								{t("studio.remake.ws.relationLabel", { count: focusRel.count })}
							</span>
						</div>
						<p className="rmk-graph-inspector-text">
							{focusRel.lines.length > 0
								? focusRel.lines.slice(0, 3).join(" / ")
								: t("studio.remake.ws.relationNoLines")}
						</p>
					</>
				) : focusChar ? (
					<>
						<div className="rmk-graph-inspector-id">
							{focusChar.photoUrl ? (
								<img className="rmk-graph-avatar" src={focusChar.photoUrl} alt="" />
							) : (
								<span className="rmk-graph-avatar">
									{focusChar.name.trim().slice(0, 1)}
								</span>
							)}
							<div className="rmk-graph-inspector-who">
								<span className="rmk-graph-inspector-name">{focusChar.name}</span>
								<span className="rmk-graph-inspector-role">
									{focusChar.role ?? t("studio.remake.ws.noRole")}
								</span>
							</div>
						</div>
						<dl className="rmk-graph-inspector-facts">
							<div>
								<dt>{t("studio.remake.ws.factDescription")}</dt>
								<dd>{focusChar.description || "—"}</dd>
							</div>
							<div>
								<dt>{t("studio.remake.ws.factVoice")}</dt>
								<dd>{focusChar.voiceStyle || "—"}</dd>
							</div>
							<div>
								<dt>{t("studio.remake.ws.factCooccur")}</dt>
								<dd>{factCount(focusChar.id)}</dd>
							</div>
							{keyLines(focusChar.id).length > 0 ? (
								<div>
									<dt>{t("studio.remake.ws.factLines")}</dt>
									<dd>{keyLines(focusChar.id).join(" / ")}</dd>
								</div>
							) : null}
						</dl>
					</>
				) : (
					<p className="rmk-graph-inspector-hint">{t("studio.remake.ws.graphHint")}</p>
				)}
			</div>
		</div>
	);
}
