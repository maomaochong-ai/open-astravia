import { cn } from "@astravia-org/ui/utils";
import { memo, type CSSProperties, type JSX, type RefObject, useEffect, useId, useMemo, useRef, useState } from "react";
import {
	CELL_GAP,
	calloutCurve,
	type HexCoord,
	hexAdjacent,
	hexCenter,
	hexPath,
	hiveCell,
	hiveRingOf,
	type Point,
} from "./hive-geometry";
import { PixelBee } from "./PixelBee";
import { SWARM_COORDINATOR_COLOR, swarmWorkerColor } from "./pixel-bee-data";
import { memberDisplayName, type SwarmLabels, swarmStatusText } from "./swarm-labels";
import { useMotionPhaseLock } from "./swarm-motion";
import {
	type BeeState,
	coordinatorBeeState,
	formatSwarmCost,
	SWARM_COORDINATOR_ID,
	type SwarmMemberId,
	type SwarmPostView,
	type SwarmViewModel,
	type SwarmWorkerView,
	visibleBeeState,
} from "./swarm-view-model";
import "./swarm.css";

/** Cell radius before the hive is scaled to fit its pane. */
const R = 40;
const CELL_W = R * Math.sqrt(3);
const CELL_H = 2 * R;
/** Distance from a cell's centre to the middle of the wall it shares with a neighbour, over cos 30°. */
const PITCH = R * CELL_GAP;
/** Cells fill the comb up to a wall about three pixels thick. */
const CELL_R = PITCH - 1.9;
const CORNER = 6;
const CELL_SHAPE = hexPath(0, 0, CELL_R, CORNER);
const CELL_OUTLINE = hexPath(0, 0, CELL_R - 1, CORNER);
const CELL_BEVEL = hexPath(0, 0, CELL_R - 3, CORNER - 1);
const SELECTED_OUTLINE = hexPath(0, 0, CELL_R + 3.5, CORNER + 1);
const CALLOUT_OUTLINE = hexPath(0, 0, CELL_R + 2.5, CORNER + 1);
/** Room around the outer ring for the call-out ring and bubbles. */
const MARGIN = 24;
/** How long the latest post stays up as a bubble. */
export const SWARM_BUBBLE_MS = 6000;
const BUBBLE_FADE_MS = 300;
const DEFAULT_SIZE = { width: 400, height: 480 } as const;

type CellBorder = "solid-own" | "dashed-own" | "solid-danger" | "dashed-muted" | "none";

/** ui.md 「格子」 border table. */
export function hiveCellBorder(state: BeeState): CellBorder {
	switch (state) {
		case "working":
			return "solid-own";
		case "waiting":
			return "dashed-own";
		case "blocked":
			return "solid-danger";
		case "queued":
			return "dashed-muted";
		default:
			return "none";
	}
}

function borderStroke(border: CellBorder, color: string): { stroke: string; strokeWidth: number; dash?: string } | null {
	switch (border) {
		case "solid-own":
			return { stroke: color, strokeWidth: 2 };
		case "dashed-own":
			return { stroke: color, strokeWidth: 1.6, dash: "4 4" };
		case "solid-danger":
			return { stroke: "var(--destructive)", strokeWidth: 2 };
		case "dashed-muted":
			return { stroke: "var(--muted-foreground)", strokeWidth: 1.4, dash: "3 4" };
		case "none":
			return null;
	}
}

interface HiveMember {
	readonly id: SwarmMemberId;
	readonly coord: HexCoord;
	readonly color: string;
	readonly state: BeeState;
	readonly worker: SwarmWorkerView | null;
}

function useElementSize(ref: RefObject<HTMLElement | null>): { width: number; height: number } {
	const [size, setSize] = useState<{ width: number; height: number }>(DEFAULT_SIZE);
	useEffect(() => {
		const element = ref.current;
		if (!element || typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(([entry]) => {
			if (!entry) return;
			const { width, height } = entry.contentRect;
			if (width > 0 && height > 0) setSize({ width, height });
		});
		observer.observe(element);
		return () => observer.disconnect();
	}, [ref]);
	return size;
}

interface Bubble {
	readonly seq: number;
	readonly from: SwarmMemberId;
	readonly text: string;
	readonly question: boolean;
	readonly leaving: boolean;
}

function latestMessage(posts: readonly SwarmPostView[]): Extract<SwarmPostView, { kind: "message" }> | null {
	for (let i = posts.length - 1; i >= 0; i--) {
		const post = posts[i]!;
		if (post.kind === "message") return post;
	}
	return null;
}

/**
 * The latest post floats over its author's cell for six seconds; a newer post replaces it, so there is
 * never more than one. Posts already on the board when the hive opens are history and get no bubble.
 */
function useLatestBubble(posts: readonly SwarmPostView[]): Bubble | null {
	const latest = latestMessage(posts);
	const seq = latest?.seq ?? null;
	const from = latest?.from ?? "";
	const firstLine = latest?.text.split("\n").find((line) => line.trim().length > 0) ?? "";
	const question = latest?.intent === "question";
	const seenSeq = useRef(seq);
	const [bubble, setBubble] = useState<Bubble | null>(null);
	useEffect(() => {
		if (seq === null || seq === seenSeq.current) return;
		seenSeq.current = seq;
		setBubble({ seq, from, text: firstLine, question, leaving: false });
		const fade = window.setTimeout(
			() => setBubble((current) => (current?.seq === seq ? { ...current, leaving: true } : current)),
			SWARM_BUBBLE_MS,
		);
		const remove = window.setTimeout(
			() => setBubble((current) => (current?.seq === seq ? null : current)),
			SWARM_BUBBLE_MS + BUBBLE_FADE_MS,
		);
		return () => {
			window.clearTimeout(fade);
			window.clearTimeout(remove);
		};
	}, [seq, from, firstLine, question]);
	return bubble;
}

export interface SwarmHiveViewProps {
	readonly model: SwarmViewModel;
	readonly labels: SwarmLabels;
	/** The cell whose details fill the bar at the bottom. */
	readonly selectedId: SwarmMemberId | null;
	/** A click on a cell that is not selected. */
	readonly onSelectMember: (id: SwarmMemberId) => void;
	/** A click on the selected cell: open that member's record (the coordinator's is the conversation). */
	readonly onOpenMember: (id: SwarmMemberId) => void;
	/** The bar with the selected member's details; off where the overview beside the hive already shows them. */
	readonly detailBar?: boolean;
	readonly className?: string;
}

/**
 * The swarm as a honeycomb: coordinator in the centre, workers round it in dispatch order. Cells never
 * move; a retired worker leaves an empty cell. Fill height is todo progress, the border is the state.
 */
export const SwarmHiveView = memo(function SwarmHiveView({
	model,
	labels,
	selectedId,
	onSelectMember,
	onOpenMember,
	detailBar = true,
	className,
}: SwarmHiveViewProps): JSX.Element {
	const paneRef = useRef<HTMLDivElement>(null);
	const layerRef = useRef<HTMLDivElement>(null);
	const clipPrefix = useId();
	const size = useElementSize(paneRef);
	const bubble = useLatestBubble(model.posts);

	const members = useMemo<HiveMember[]>(() => {
		const list: HiveMember[] = [
			{
				id: SWARM_COORDINATOR_ID,
				coord: { q: 0, r: 0 },
				color: SWARM_COORDINATOR_COLOR,
				state: coordinatorBeeState(model.coordinator, model.paused),
				worker: null,
			},
		];
		for (const worker of model.workers) {
			// A retired worker leaves an empty cell, except in a finished swarm, where it stays as a grey bee.
			if (worker.status.kind === "retired" && !model.ended) continue;
			list.push({
				id: worker.id,
				coord: hiveCell(worker.dispatchIndex),
				color: swarmWorkerColor(worker.dispatchIndex),
				state: visibleBeeState(worker, model.paused),
				worker,
			});
		}
		return list;
	}, [model.coordinator, model.ended, model.paused, model.workers]);
	const byId = useMemo(() => new Map(members.map((member) => [member.id, member])), [members]);

	// Fit two rings (the default 16 workers) from the start, so the hive does not rescale as it fills.
	const lastIndex = model.workers.reduce((max, worker) => Math.max(max, worker.dispatchIndex), -1);
	const rings = Math.max(2, lastIndex < 0 ? 0 : hiveRingOf(lastIndex));
	const needW = (2 * rings + 1) * CELL_W * 1.08 + 2 * MARGIN;
	const needH = (rings * 3 + 2) * R * 1.08 + 2 * MARGIN;
	const scale = Math.min(1, size.width / needW, size.height / needH);
	const width = size.width / scale;
	const height = size.height / scale;
	const center: Point = { x: width / 2, y: height / 2 };
	const at = (coord: HexCoord): Point => {
		const offset = hexCenter(coord, R);
		return { x: center.x + offset.x, y: center.y + offset.y };
	};

	const resting = model.paused || model.ended;
	const ringFor = new Map<SwarmMemberId, string>();
	if (!model.ended) {
		for (const callout of model.callouts) {
			const from = byId.get(callout.from);
			if (callout.intent === "question" && from && byId.has(callout.to)) ringFor.set(callout.to, from.color);
		}
	}
	const links = resting
		? []
		: model.callouts.flatMap((callout) => {
				const from = byId.get(callout.from);
				const to = byId.get(callout.to);
				if (!from || !to || hexAdjacent(from.coord, to.coord) || from.id === to.id) return [];
				const a = at(from.coord);
				const b = at(to.coord);
				return [{ key: `${callout.from}>${callout.to}`, a, b, color: from.color, inform: callout.intent === "inform" }];
			});
	useMotionPhaseLock(layerRef, [links.length, ringFor.size, resting]);

	const selected = selectedId ? byId.get(selectedId) : undefined;
	const bubbleMember = bubble && !resting ? byId.get(bubble.from) : undefined;

	return (
		<div className={cn("swarm-surface flex min-h-0 flex-1 flex-col", className)}>
			<div ref={paneRef} className="relative min-h-0 flex-1 overflow-hidden">
				<div
					ref={layerRef}
					className="absolute top-0 left-0 origin-top-left"
					style={{ width, height, transform: scale < 1 ? `scale(${scale})` : undefined }}
				>
					<HiveComb id={`${clipPrefix}-comb`} width={width} height={height} center={center} />
					{members.map((member) => {
						const p = at(member.coord);
						const isCoordinator = member.worker === null;
						const name = isCoordinator ? labels.coordinator : (member.worker?.name ?? "");
						const todo = member.worker?.todo;
						const progress = todo && todo.total > 0 ? Math.min(1, todo.done / todo.total) : 0;
						const fill = 2 * CELL_R * progress;
						const stroke = borderStroke(hiveCellBorder(isCoordinator ? "idle" : member.state), member.color);
						const ring = ringFor.get(member.id);
						const isSelected = member.id === selectedId;
						const clipId = `${clipPrefix}-${member.id}`;
						return (
							<button
								key={member.id}
								type="button"
								data-member={member.id}
								data-border={isCoordinator ? "none" : hiveCellBorder(member.state)}
								aria-pressed={isSelected}
								aria-label={beeLabel(member, labels, model.paused)}
								onClick={() => (isSelected ? onOpenMember(member.id) : onSelectMember(member.id))}
								className="swarm-hive-cell absolute flex flex-col items-center justify-center gap-px outline-none focus-visible:[&>svg:first-child]:opacity-80"
								style={{ left: p.x - CELL_W / 2, top: p.y - R, width: CELL_W, height: CELL_H }}
							>
								<svg
									aria-hidden
									className="pointer-events-none absolute -inset-1.5 overflow-visible"
									viewBox={`${-CELL_W / 2 - 6} ${-R - 6} ${CELL_W + 12} ${CELL_H + 12}`}
								>
									<defs>
										<clipPath id={clipId}>
											<path d={CELL_SHAPE} />
										</clipPath>
										<linearGradient id={`${clipId}-honey`} x1="0" y1="0" x2="0" y2="1">
											<stop offset="0" stopColor={member.color} stopOpacity={0.32} />
											<stop offset="1" stopColor={member.color} stopOpacity={0.14} />
										</linearGradient>
									</defs>
									<path d={CELL_SHAPE} fill="var(--swarm-comb-occupied)" />
									<path d={CELL_BEVEL} fill="none" stroke="var(--swarm-comb-bevel)" strokeWidth={1} />
									{fill > 0 ? (
										<g data-honey={progress} clipPath={`url(#${clipId})`}>
											<rect
												x={-PITCH}
												y={CELL_R - fill}
												width={2 * PITCH}
												height={fill}
												fill={`url(#${clipId}-honey)`}
											/>
											{/* The honey's surface. */}
											<line
												x1={-PITCH}
												x2={PITCH}
												y1={CELL_R - fill + 0.5}
												y2={CELL_R - fill + 0.5}
												stroke={member.color}
												strokeOpacity={0.55}
											/>
										</g>
									) : null}
									{isCoordinator ? (
										<path
											d={CELL_OUTLINE}
											fill="none"
											stroke={SWARM_COORDINATOR_COLOR}
											strokeOpacity={0.55}
											strokeWidth={1.4}
										/>
									) : null}
									{stroke ? (
										<path
											d={CELL_OUTLINE}
											fill="none"
											stroke={stroke.stroke}
											strokeWidth={stroke.strokeWidth}
											strokeDasharray={stroke.dash}
										/>
									) : null}
									{isSelected ? (
										<path
											d={SELECTED_OUTLINE}
											fill="none"
											stroke="var(--foreground)"
											strokeWidth={1.4}
											strokeOpacity={0.7}
										/>
									) : null}
								</svg>
								{ring ? (
									<svg
										aria-hidden
										data-callout-ring={ring}
										className={cn(
											"pointer-events-none absolute -inset-1.5 overflow-visible",
											!resting && "swarm-hive-callout-ring--live",
										)}
										viewBox={`${-CELL_W / 2 - 6} ${-R - 6} ${CELL_W + 12} ${CELL_H + 12}`}
									>
										<path d={CALLOUT_OUTLINE} fill="none" stroke={ring} strokeWidth={2.5} />
									</svg>
								) : null}
								<PixelBee
									kind={isCoordinator ? "queen" : "worker"}
									color={member.color}
									state={member.state}
									size={isCoordinator ? 38 : 34}
									className="-mt-0.5"
								/>
								<span className="relative max-w-[62px] truncate font-mono text-[11px] font-medium text-foreground">
									{name}
								</span>
							</button>
						);
					})}
					{/* Call-out curves sit over the cells so a curve between distant cells stays visible. */}
					{links.length > 0 ? (
						<svg aria-hidden className="pointer-events-none absolute inset-0" width={width} height={height}>
							{links.map((link) => (
								<path
									key={link.key}
									data-callout-link={link.key}
									d={calloutCurve(link.a, link.b).path}
									fill="none"
									stroke={link.color}
									strokeWidth={2}
									strokeLinecap="round"
									strokeOpacity={0.75}
									strokeDasharray={link.inform ? "3 5" : undefined}
								/>
							))}
						</svg>
					) : null}
					{links.map((link) => {
						const length = Math.hypot(link.b.x - link.a.x, link.b.y - link.a.y);
						const angle = Math.atan2(link.b.y - link.a.y, link.b.x - link.a.x);
						return (
							<div
								key={link.key}
								aria-hidden
								className="pointer-events-none absolute top-0 left-0"
								style={{ transform: `translate(${link.a.x}px, ${link.a.y}px) rotate(${angle}rad)` }}
							>
								<div
									className="swarm-hive-link-dot -mt-[3.5px] -ml-[3.5px] size-[7px] rounded-full"
									style={{ background: link.color, "--swarm-link-length": `${length}px` } as CSSProperties}
								/>
							</div>
						);
					})}
					{bubble && bubbleMember ? (
						<div
							key={bubble.seq}
							role="status"
							data-bubble={bubble.from}
							data-leaving={bubble.leaving ? "" : undefined}
							className={cn(
								"swarm-hive-bubble pointer-events-none absolute z-10 flex max-w-[220px] items-center gap-1.5 rounded-full bg-popover px-2.5 py-1 text-[12px] text-popover-foreground shadow-md",
								bubble.question && "font-semibold",
							)}
							style={{ left: at(bubbleMember.coord).x, top: at(bubbleMember.coord).y - R - 4 }}
						>
							<i aria-hidden className="size-2 shrink-0" style={{ background: bubbleMember.color }} />
							<span className="truncate">{bubble.text}</span>
						</div>
					) : null}
				</div>
			</div>
			{detailBar ? <HiveDetailBar member={selected} model={model} labels={labels} /> : null}
		</div>
	);
});

/**
 * The comb behind the cells: one tiled pattern of recessed cells between wax walls, lined up with the
 * members' cells, and a honey glow round the queen. The `.swarm-hive-comb` mask fades it out towards
 * every edge of the pane.
 */
function HiveComb({
	id,
	width,
	height,
	center,
}: {
	readonly id: string;
	readonly width: number;
	readonly height: number;
	readonly center: Point;
}): JSX.Element {
	const tileW = Math.sqrt(3) * PITCH;
	const tileH = 3 * PITCH;
	const centres: readonly Point[] = [
		{ x: 0, y: 0 },
		{ x: tileW, y: 0 },
		{ x: tileW / 2, y: tileH / 2 },
		{ x: 0, y: tileH },
		{ x: tileW, y: tileH },
	];
	return (
		<svg aria-hidden data-hive-comb className="swarm-hive-comb absolute inset-0" width={width} height={height}>
			<defs>
				<pattern id={`${id}-tile`} patternUnits="userSpaceOnUse" x={center.x} y={center.y} width={tileW} height={tileH}>
					<rect width={tileW} height={tileH} fill="var(--swarm-comb-wall)" />
					{centres.map((point) => (
						<path
							key={`${point.x},${point.y}`}
							d={hexPath(point.x, point.y, CELL_R, CORNER)}
							fill="var(--swarm-comb-cell)"
						/>
					))}
				</pattern>
				<radialGradient id={`${id}-glow`}>
					<stop offset="0" stopColor={SWARM_COORDINATOR_COLOR} style={{ stopOpacity: "var(--swarm-comb-glow)" }} />
					<stop offset="1" stopColor={SWARM_COORDINATOR_COLOR} stopOpacity={0} />
				</radialGradient>
			</defs>
			<rect width={width} height={height} fill={`url(#${id}-tile)`} />
			<circle cx={center.x} cy={center.y} r={PITCH * 3.2} fill={`url(#${id}-glow)`} />
		</svg>
	);
}

function beeLabel(member: HiveMember, labels: SwarmLabels, paused: boolean): string {
	if (!member.worker) {
		const state = paused ? labels.state.paused : labels.coordinatorState[member.state === "working" ? "thinking" : "standby"];
		return labels.beeName(labels.coordinator, state, null);
	}
	const text = swarmStatusText(member.worker, paused, labels);
	return labels.beeName(memberDisplayName(member.worker.name), text.state, text.detail);
}

function HiveDetailBar({
	member,
	model,
	labels,
}: {
	readonly member: HiveMember | undefined;
	readonly model: SwarmViewModel;
	readonly labels: SwarmLabels;
}): JSX.Element {
	if (!member) return <div className="min-h-16 shrink-0" />;
	if (!member.worker) {
		const state = model.paused
			? labels.state.paused
			: labels.coordinatorState[model.coordinator.state];
		return (
			<div data-detail={member.id} className="flex min-h-16 shrink-0 items-center gap-3 px-[18px] pt-3 pb-4">
				<PixelBee kind="queen" color={member.color} state={member.state} size={40} />
				<div className="min-w-0">
					<div className="font-mono text-[13px] font-semibold text-foreground">{labels.coordinator}</div>
					<div className="truncate text-[12px] text-muted-foreground">
						{state} · {labels.openRecordHint}
					</div>
				</div>
			</div>
		);
	}
	const worker = member.worker;
	const text = swarmStatusText(worker, model.paused, labels);
	const parts = [text.detail ? `${text.state} · ${text.detail}` : text.state];
	if (worker.todo) parts.push(labels.todo(worker.todo.done, worker.todo.total));
	parts.push(formatSwarmCost(worker.costUsd));
	return (
		<div data-detail={member.id} className="flex min-h-16 shrink-0 items-center gap-3 px-[18px] pt-3 pb-4">
			<PixelBee kind="worker" color={member.color} state={member.state} size={40} />
			<div className="min-w-0 flex-1">
				<div className="flex min-w-0 items-center gap-1.5">
					<span className="truncate font-mono text-[13px] font-semibold text-foreground">
						{memberDisplayName(worker.name)}
					</span>
					<SwarmTag>{labels.workerKind[worker.kind]}</SwarmTag>
					{worker.unlandedFiles > 0 ? <SwarmTag>{labels.unlanded(worker.unlandedFiles)}</SwarmTag> : null}
				</div>
				<div className="truncate text-[12px] text-muted-foreground">{parts.join(" · ")}</div>
			</div>
		</div>
	);
}

function SwarmTag({ children }: { readonly children: string }): JSX.Element {
	return (
		<span className="shrink-0 rounded-full bg-foreground/[0.06] px-[7px] py-px text-[11px] text-muted-foreground">
			{children}
		</span>
	);
}
