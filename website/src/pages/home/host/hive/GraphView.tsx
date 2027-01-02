import type { CSSProperties, RefObject } from "react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTr } from "../../../../app/i18n";
import { BeeAvatar } from "../BeeAvatar";
import type { HostSession, HostTaskStatus } from "../data";
import { ownerColor } from "../TaskList";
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
} from "../swarm/hive-geometry";
import { PixelBee, type BeeState } from "../swarm/PixelBee";
import { useMotionPhaseLock } from "../swarm/swarm-motion";
import {
	formatHiveCost,
	HIVE_CALLOUTS,
	HIVE_POSTS,
	hiveStateLabel,
	hiveStatusDetail,
	HIVE_TASK_STATUS_LABELS,
	hiveWorkerInfo,
	type HiveBoardPost,
	type HiveCallout,
	type HiveWorkerInfo,
} from "./hive-data";
import "./hive-graph.css";

/** 与宿主 SwarmHiveView 相同的几何参数：中心蜂后，第一圈 6 格，第二圈 12 格。 */
const R = 40;
const CELL_W = R * Math.sqrt(3);
const CELL_H = 2 * R;
const PITCH = R * CELL_GAP;
const CELL_R = PITCH - 1.9;
const CORNER = 6;
const CELL_SHAPE = hexPath(0, 0, CELL_R, CORNER);
const CELL_OUTLINE = hexPath(0, 0, CELL_R - 1, CORNER);
const CELL_BEVEL = hexPath(0, 0, CELL_R - 3, CORNER - 1);
const SELECTED_OUTLINE = hexPath(0, 0, CELL_R + 3.5, CORNER + 1);
const CALLOUT_OUTLINE = hexPath(0, 0, CELL_R + 2.5, CORNER + 1);
/** 外圈留给提示环和气泡的空间。 */
const MARGIN = 24;
const DEFAULT_SIZE = { width: 400, height: 480 } as const;
/** 最新留言气泡停留时间与淡出时长。 */
const BUBBLE_MS = 6000;
const BUBBLE_FADE_MS = 300;
const NODE_VIEW_BOX = `${-CELL_W / 2 - 6} ${-R - 6} ${CELL_W + 12} ${CELL_H + 12}`;
const QUEEN_COLOR = "#F5B82E";
const WORKER_LABEL = "工蜂在隔离副本里并行处理自己的子任务。";
const QUEEN_ROLE = "蜂后负责拆解目标并做文件级合并。";

type NodeStyle = CSSProperties & { "--av"?: string };
type LinkDotStyle = CSSProperties & { "--link-length"?: string };

export type HiveCellBorder =
	| "solid-own"
	| "dashed-own"
	| "solid-danger"
	| "dashed-muted"
	| "solid-idle"
	| "dashed-retired"
	| "dashed-paused";

/** 格子边框语义：working / waiting / blocked / queued / idle / retired / paused 各有区分。 */
export function hiveCellBorder(state: BeeState): HiveCellBorder {
	switch (state) {
		case "working":
			return "solid-own";
		case "waiting":
			return "dashed-own";
		case "blocked":
			return "solid-danger";
		case "queued":
			return "dashed-muted";
		case "idle":
			return "solid-idle";
		case "retired":
			return "dashed-retired";
		case "paused":
			return "dashed-paused";
	}
}

function borderStroke(border: HiveCellBorder, color: string): { stroke: string; strokeWidth: number; dash?: string } {
	switch (border) {
		case "solid-own":
			return { stroke: color, strokeWidth: 2 };
		case "dashed-own":
			return { stroke: color, strokeWidth: 1.6, dash: "4 4" };
		case "solid-danger":
			return { stroke: "var(--destructive, #ff5b5b)", strokeWidth: 2 };
		case "dashed-muted":
			return { stroke: "var(--host-muted, #8a90a0)", strokeWidth: 1.4, dash: "3 4" };
		case "solid-idle":
			return { stroke: `color-mix(in oklab, ${color} 55%, var(--host-border, #3a3a3a))`, strokeWidth: 1.2 };
		case "dashed-retired":
			return { stroke: "var(--host-muted, #8a90a0)", strokeWidth: 1.2, dash: "2 3" };
		case "dashed-paused":
			return {
				stroke: `color-mix(in oklab, ${color} 45%, var(--host-muted, #8a90a0))`,
				strokeWidth: 1.4,
				dash: "5 3",
			};
	}
}

function useElementSize(ref: RefObject<HTMLElement | null>): { width: number; height: number } {
	const [size, setSize] = useState<{ width: number; height: number }>(DEFAULT_SIZE);
	useEffect(() => {
		const element = ref.current;
		if (!element || typeof ResizeObserver === "undefined") return;
		const apply = (width: number, height: number) => {
			if (width > 0 && height > 0) setSize({ width, height });
		};
		const rect = element.getBoundingClientRect();
		apply(rect.width, rect.height);
		const observer = new ResizeObserver(([entry]) => {
			if (!entry) return;
			apply(entry.contentRect.width, entry.contentRect.height);
		});
		observer.observe(element);
		return () => observer.disconnect();
	}, [ref]);
	return size;
}

interface Bubble {
	readonly seq: number;
	readonly from: string;
	readonly text: string;
	readonly question: boolean;
	readonly leaving: boolean;
}

function latestMessage(posts: readonly HiveBoardPost[]): Extract<HiveBoardPost, { kind: "message" }> | null {
	for (let index = posts.length - 1; index >= 0; index -= 1) {
		const post = posts[index];
		if (post?.kind === "message") return post;
	}
	return null;
}

/**
 * 最新留言在作者格子上方弹出，约 6 秒后淡出；更新的留言替换旧气泡，同一时间只有一条。
 * 与宿主不同，官网是静态演示：打开时就展示一条新留言气泡。
 */
function useLatestBubble(posts: readonly HiveBoardPost[]): Bubble | null {
	const latest = latestMessage(posts);
	const seq = latest?.seq ?? null;
	const from = latest?.from ?? "";
	const firstLine = latest?.text.split("\n").find((line) => line.trim().length > 0) ?? "";
	const question = latest?.intent === "question";
	const seenSeq = useRef<number | null>(null);
	const [bubble, setBubble] = useState<Bubble | null>(null);
	useEffect(() => {
		if (seq === null || seq === seenSeq.current) return;
		seenSeq.current = seq;
		setBubble({ seq, from, text: firstLine, question, leaving: false });
		const fade = window.setTimeout(
			() => setBubble((current) => (current?.seq === seq ? { ...current, leaving: true } : current)),
			BUBBLE_MS,
		);
		const remove = window.setTimeout(
			() => setBubble((current) => (current?.seq === seq ? null : current)),
			BUBBLE_MS + BUBBLE_FADE_MS,
		);
		return () => {
			window.clearTimeout(fade);
			window.clearTimeout(remove);
		};
	}, [seq, from, firstLine, question]);
	return bubble;
}

interface HiveMember {
	readonly id: string;
	readonly coord: HexCoord;
	readonly color: string;
	readonly state: BeeState;
	readonly info: HiveWorkerInfo | null;
}

function buildCallouts(owners: readonly string[]): HiveCallout[] {
	const members = new Set<string>(["queen", ...owners]);
	const list: HiveCallout[] = [];
	const seen = new Set<string>();
	const add = (from: string, to: string, intent: HiveCallout["intent"]): void => {
		if (from === to || list.length >= 3) return;
		if (!members.has(from) || !members.has(to)) return;
		const key = from < to ? `${from}|${to}` : `${to}|${from}`;
		if (seen.has(key)) return;
		seen.add(key);
		list.push({ from, to, intent });
	};
	for (const callout of HIVE_CALLOUTS) add(callout.from, callout.to, callout.intent);
	for (const owner of owners) add("queen", owner, "inform");
	for (let gap = 2; gap < owners.length && list.length < 3; gap += 1) {
		for (let index = 0; index < owners.length && list.length < 3; index += 1) {
			const other = owners[(index + gap) % owners.length];
			if (!other || index === (index + gap) % owners.length) continue;
			if (hexAdjacent(hiveCell(index), hiveCell((index + gap) % owners.length))) continue;
			add(owners[index]!, other, "inform");
		}
	}
	return list;
}

/** 蜂巢图视图：按面板尺寸等比缩放的蜂窝、蜂后居中、工蜂环绕、状态边框与 todo 进度填充。 */
export function HiveGraphView({
	session,
	paused,
	ended,
}: {
	session: HostSession;
	paused: boolean;
	ended: boolean;
}) {
	const t = useTr();
	const paneRef = useRef<HTMLDivElement>(null);
	const layerRef = useRef<HTMLDivElement>(null);
	const clipPrefix = useId().replace(/[^a-zA-Z0-9_-]/g, "");
	const size = useElementSize(paneRef);
	const [selected, setSelected] = useState<string | null>(null);
	const [recordOpen, setRecordOpen] = useState(false);

	const tasks = session.tasks;
	const owners = useMemo(() => [...new Set(tasks.map((task) => task.owner))], [tasks]);
	const busy = tasks.some((task) => task.status === "doing");
	const queenState: BeeState = ended ? "retired" : paused ? "paused" : busy ? "working" : "idle";
	const infos = useMemo(() => {
		const map = new Map<string, HiveWorkerInfo>();
		for (const owner of owners) map.set(owner, hiveWorkerInfo(session, owner, paused, ended));
		return map;
	}, [session, owners, paused, ended]);

	const activePosts = useMemo(() => {
		const memberIds = new Set<string>(["queen", ...owners]);
		return HIVE_POSTS.filter((post) =>
			post.kind === "message" ? memberIds.has(post.from) : memberIds.has(post.event.worker),
		);
	}, [owners]);
	const bubble = useLatestBubble(activePosts);

	const members = useMemo<HiveMember[]>(() => {
		const list: HiveMember[] = [
			{ id: "queen", coord: { q: 0, r: 0 }, color: QUEEN_COLOR, state: queenState, info: null },
		];
		owners.forEach((owner, index) => {
			const info = infos.get(owner);
			list.push({
				id: owner,
				coord: hiveCell(index),
				color: ownerColor(owner),
				state: info?.state ?? "queued",
				info: info ?? null,
			});
		});
		return list;
	}, [infos, owners, queenState]);
	const byId = useMemo(() => new Map(members.map((member) => [member.id, member])), [members]);

	// 起始就按两圈排版，工蜂陆续出现时蜂窝不会跟着缩放抖动。
	const lastIndex = owners.length - 1;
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

	const resting = paused || ended;
	const callouts = buildCallouts(owners);
	const ringFor = new Map<string, string>();
	if (!ended) {
		for (const callout of callouts) {
			const from = byId.get(callout.from);
			if (callout.intent === "question" && from && byId.has(callout.to)) {
				ringFor.set(callout.to, from.color);
			}
		}
	}
	const links = resting
		? []
		: callouts.flatMap((callout) => {
				const from = byId.get(callout.from);
				const to = byId.get(callout.to);
				if (!from || !to || hexAdjacent(from.coord, to.coord) || from.id === to.id) return [];
				const a = at(from.coord);
				const b = at(to.coord);
				return [
					{
						key: `${callout.from}>${callout.to}`,
						a,
						b,
						path: calloutCurve(a, b).path,
						color: from.color,
						inform: callout.intent === "inform",
					},
				];
			});
	useMotionPhaseLock(layerRef, [links.length, ringFor.size, resting]);

	const bubbleMember = bubble && !resting ? byId.get(bubble.from) : undefined;

	const selectedMember = selected ? byId.get(selected) : undefined;
	const selectedOwner = selected && selected !== "queen" ? selected : null;
	const selectedInfo = selectedOwner ? infos.get(selectedOwner) ?? null : null;
	const selectedTasks = selectedOwner ? tasks.filter((task) => task.owner === selectedOwner) : [];
	const selectedState: BeeState = selectedMember?.state ?? queenState;
	const selectedDetail = selectedInfo ? hiveStatusDetail(selectedInfo, t) : null;
	const taskStatusLabel = (status: HostTaskStatus): string => t(HIVE_TASK_STATUS_LABELS[status]);

	const pickMember = (id: string): void => {
		if (selected === id) {
			setRecordOpen((open) => !open);
			return;
		}
		setSelected(id);
		setRecordOpen(false);
	};

	const recordSummary =
		selected === "queen"
			? t(QUEEN_ROLE)
			: selectedInfo && selectedInfo.tasks[0]
				? t(selectedInfo.tasks[0].label)
				: t("同步进度到留言板");

	return (
		<div className="host-hive__view host-graph" role="group" aria-label={t("蜂巢图")}>
			<div
				ref={paneRef}
				className={
					ended
						? "host-graph__hive is-ended"
						: paused
							? "host-graph__hive is-paused"
							: "host-graph__hive"
				}
			>
				<div
					ref={layerRef}
					className="host-graph__layer"
					style={{ width, height, transform: scale < 1 ? `scale(${scale})` : undefined }}
				>
					<HiveComb id={`${clipPrefix}-comb`} width={width} height={height} center={center} />
					{members.map((member) => {
						const point = at(member.coord);
						const isQueen = member.id === "queen";
						const name = isQueen ? t("蜂后") : `@${member.id}`;
						const info = member.info;
						const todo = info?.todo;
						const progress = todo && todo.total > 0 ? Math.min(1, todo.done / todo.total) : 0;
						const fill = 2 * CELL_R * progress;
						const border = hiveCellBorder(member.state);
						const stroke = isQueen ? null : borderStroke(border, member.color);
						const ring = ringFor.get(member.id);
						const isSelected = member.id === selected;
						const clipId = `${clipPrefix}-${member.id}`;
						const statusText = isQueen
							? hiveStateLabel(member.state, t)
							: info
								? `${hiveStateLabel(member.state, t)}${
										hiveStatusDetail(info, t) ? ` · ${hiveStatusDetail(info, t)}` : ""
									}`
								: hiveStateLabel(member.state, t);
						return (
							<button
								key={member.id}
								className={
									isQueen
										? isSelected
											? "host-graph__node host-graph__node--queen is-active"
											: "host-graph__node host-graph__node--queen"
										: isSelected
											? "host-graph__node is-active"
											: "host-graph__node"
								}
								type="button"
								aria-pressed={isSelected}
								aria-label={`${name} · ${statusText}`}
								data-state={member.state}
								data-border={isQueen ? "none" : border}
								style={
									{
										left: point.x - CELL_W / 2,
										top: point.y - R,
										width: CELL_W,
										height: CELL_H,
										"--av": member.color,
									} as NodeStyle
								}
								onClick={() => pickMember(member.id)}
							>
								<svg
									className="host-graph__node-cell"
									aria-hidden="true"
									viewBox={NODE_VIEW_BOX}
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
									<path
										d={CELL_BEVEL}
										fill="none"
										stroke="var(--swarm-comb-bevel)"
										strokeWidth={1}
									/>
									{fill > 0 ? (
										<g clipPath={`url(#${clipId})`}>
											<rect
												x={-PITCH}
												y={CELL_R - fill}
												width={2 * PITCH}
												height={fill}
												fill={`url(#${clipId}-honey)`}
											/>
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
									{isQueen ? (
										<path
											d={CELL_OUTLINE}
											fill="none"
											stroke={QUEEN_COLOR}
											strokeOpacity={0.55}
											strokeWidth={1.4}
										/>
									) : null}
									{stroke ? (
										<path
											className="host-graph__node-stroke"
											d={CELL_OUTLINE}
											fill="none"
											stroke={stroke.stroke}
											strokeWidth={stroke.strokeWidth}
											strokeDasharray={stroke.dash}
										/>
									) : null}
									{isSelected ? (
										<path
											className="host-graph__node-outline"
											d={SELECTED_OUTLINE}
											fill="none"
											stroke="var(--host-fg)"
											strokeWidth={1.4}
											strokeOpacity={0.7}
										/>
									) : null}
								</svg>
								{ring ? (
									<svg
										className={
											resting
												? "host-graph__callout-ring"
												: "host-graph__callout-ring is-live"
										}
										aria-hidden="true"
										data-callout-ring={ring}
										viewBox={NODE_VIEW_BOX}
									>
										<path d={CALLOUT_OUTLINE} fill="none" stroke={ring} strokeWidth={2.5} />
									</svg>
								) : null}
								<PixelBee
									kind={isQueen ? "queen" : "worker"}
									color={member.color}
									state={member.state}
									size={isQueen ? 38 : 34}
									className="host-graph__node-bee"
								/>
								<span className="host-graph__node-label">{name}</span>
							</button>
						);
					})}
					{links.length > 0 ? (
						<svg
							className="host-graph__links"
							aria-hidden="true"
							width={width}
							height={height}
						>
							{links.map((link) => (
								<path
									key={link.key}
									className="host-graph__link"
									d={link.path}
									stroke={link.color}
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
								aria-hidden="true"
								className="host-graph__link-runner"
								style={{ transform: `translate(${link.a.x}px, ${link.a.y}px) rotate(${angle}rad)` }}
							>
								<div
									className="host-graph__link-dot"
									style={
										{
											background: link.color,
											"--link-length": `${length}px`,
										} as LinkDotStyle
									}
								/>
							</div>
						);
					})}
					{bubble && bubbleMember ? (
						<div
							key={bubble.seq}
							role="status"
							className={[
								"host-graph__bubble",
								bubble.question ? "host-graph__bubble--question" : "",
								bubble.leaving ? "is-leaving" : "",
							]
								.filter(Boolean)
								.join(" ")}
							style={{ left: at(bubbleMember.coord).x, top: at(bubbleMember.coord).y - R - 4 }}
						>
							<i aria-hidden="true" style={{ background: bubbleMember.color }} />
							<span>{t(bubble.text)}</span>
						</div>
					) : null}
				</div>
			</div>

			{selected ? (
				<section className="host-graph__detail" aria-label={t("工蜂详情")}>
					<BeeAvatar
						color={selected === "queen" ? QUEEN_COLOR : ownerColor(selected)}
						kind={selected === "queen" ? "queen" : "worker"}
						size={40}
						state={selectedState}
					/>
					<div className="host-graph__detail-who">
						<strong
							style={{
								color: `color-mix(in oklab, ${
									selected === "queen" ? QUEEN_COLOR : ownerColor(selected)
								} 72%, var(--host-fg))`,
							}}
						>
							{selected === "queen" ? t("蜂后") : `@${selected}`}
						</strong>
						<span>
							{selected === "queen"
								? `${hiveStateLabel(queenState, t)} · ${t(QUEEN_ROLE)}`
								: `${hiveStateLabel(selectedState, t)}${
										selectedDetail ? ` · ${selectedDetail}` : ""
									} · ${t(WORKER_LABEL)}`}
						</span>
					</div>
					<button
						className="host-graph__detail-toggle"
						type="button"
						aria-expanded={recordOpen}
						onClick={() => setRecordOpen((open) => !open)}
					>
						{recordOpen ? t("收起记录") : t("查看记录")}
					</button>
				</section>
			) : null}

			{selected && recordOpen ? (
				<ul className="host-worker-record">
					<li>
						<span>{t("读取相关文件并整理结论")}</span>
					</li>
					<li>
						<span>{recordSummary}</span>
					</li>
					{selectedInfo
						? selectedInfo.todos.map((todo) => (
								<li key={todo.content}>
									<span>{t(todo.content)}</span>
								</li>
							))
						: null}
				</ul>
			) : null}

			{!selected ? <p className="host-graph__note">{t("点击节点查看成员职责。")}</p> : null}

			{selectedOwner && selectedInfo ? (
				<ul className="host-graph__tasks" aria-label={t("任务列表")}>
					{selectedTasks.map((task) => (
						<li key={task.label}>
							<span>{t(task.label)}</span>
							<em>{taskStatusLabel(task.status)}</em>
						</li>
					))}
					<li>
						<span>{formatHiveCost(selectedInfo.costUsd)}</span>
						<em>{`${selectedInfo.todo.done}/${selectedInfo.todo.total}`}</em>
					</li>
				</ul>
			) : null}
		</div>
	);
}

/** 蜂窝底纹：与成员格对齐的凹陷格子，蜂后周围带一圈蜜色光晕。 */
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
}) {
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
		<svg className="host-graph__comb" aria-hidden="true" width={width} height={height}>
			<defs>
				<pattern
					id={`${id}-tile`}
					patternUnits="userSpaceOnUse"
					x={center.x}
					y={center.y}
					width={tileW}
					height={tileH}
				>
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
					<stop offset="0" stopColor={QUEEN_COLOR} style={{ stopOpacity: "var(--swarm-comb-glow)" }} />
					<stop offset="1" stopColor={QUEEN_COLOR} stopOpacity={0} />
				</radialGradient>
			</defs>
			<rect width={width} height={height} fill={`url(#${id}-tile)`} />
			<circle cx={center.x} cy={center.y} r={PITCH * 3.2} fill={`url(#${id}-glow)`} />
		</svg>
	);
}
