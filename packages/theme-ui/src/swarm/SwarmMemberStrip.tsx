import { cn } from "@astravia-org/ui/utils";
import { type JSX, type ReactNode, useEffect, useMemo, useState } from "react";
import { PixelBee } from "./PixelBee";
import { swarmWorkerColor } from "./pixel-bee-data";
import { SwarmBeeTile, Tile } from "./SwarmBeeTile";
import { memberDisplayName, type SwarmLabels, swarmStatusText } from "./swarm-labels";
import {
	SWARM_COORDINATOR_ID,
	type SwarmMemberId,
	type SwarmViewModel,
	type SwarmWorkerView,
	visibleBeeState,
} from "./swarm-view-model";

/** Live workers in the order they were dispatched, then retired ones, so a state change never reorders the row. */
function stripOrder(workers: readonly SwarmWorkerView[]): SwarmWorkerView[] {
	const byDispatch = [...workers].sort((a, b) => a.dispatchIndex - b.dispatchIndex);
	return [
		...byDispatch.filter((worker) => worker.status.kind !== "retired"),
		...byDispatch.filter((worker) => worker.status.kind === "retired"),
	];
}

const TILE = 44;

/**
 * The team as a row of portraits to pick from: the whole swarm first, then every worker. A worker's state shows
 * on its bee and in its tooltip. It scrolls sideways without a scrollbar, and the wheel scrolls it.
 */
export function SwarmMemberStrip({
	model,
	labels,
	selectedId,
	onSelect,
}: {
	readonly model: SwarmViewModel;
	readonly labels: SwarmLabels;
	/** A worker's id; the coordinator's stands for the whole swarm. */
	readonly selectedId: SwarmMemberId;
	readonly onSelect: (id: SwarmMemberId) => void;
}): JSX.Element {
	const [row, setRow] = useState<HTMLDivElement | null>(null);
	const workers = useMemo(() => stripOrder(model.workers), [model.workers]);

	// A vertical wheel moves the row sideways; once it cannot scroll, the wheel goes back to the page.
	useEffect(() => {
		if (!row) return;
		const onWheel = (event: WheelEvent) => {
			if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
			const max = row.scrollWidth - row.clientWidth;
			if (max <= 0) return;
			const next = Math.min(max, Math.max(0, row.scrollLeft + event.deltaY));
			if (next === row.scrollLeft) return;
			event.preventDefault();
			row.scrollLeft = next;
		};
		row.addEventListener("wheel", onWheel, { passive: false });
		return () => row.removeEventListener("wheel", onWheel);
	}, [row]);

	// A worker picked from elsewhere (e.g. the conversation card) is scrolled into view in the row.
	useEffect(() => {
		if (!row) return;
		const target = [...row.querySelectorAll<HTMLElement>("[data-member]")].find(
			(element) => element.dataset.member === selectedId,
		);
		if (!target || typeof target.scrollIntoView !== "function") return;
		target.scrollIntoView({ block: "nearest", inline: "nearest" });
	}, [row, selectedId, workers]);

	return (
		<div
			ref={setRow}
			role="group"
			aria-label={labels.overview.team}
			data-member-strip
			className="-mx-[18px] flex shrink-0 overflow-x-auto px-[11px] py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
		>
			<Portrait
				id={SWARM_COORDINATOR_ID}
				name={labels.overview.all}
				selected={selectedId === SWARM_COORDINATOR_ID}
				onSelect={onSelect}
			>
				<SwarmTile workers={workers} />
			</Portrait>
			{workers.map((worker) => {
				const state = visibleBeeState(worker, model.paused);
				const text = swarmStatusText(worker, model.paused, labels);
				const name = memberDisplayName(worker.name);
				return (
					<Portrait
						key={worker.id}
						id={worker.id}
						name={name}
						description={labels.beeName(name, text.state, text.detail)}
						state={state}
						// Once the whole swarm is over there is nobody left to tell the retired ones from.
						dimmed={state === "retired" && !model.ended}
						selected={worker.id === selectedId}
						onSelect={onSelect}
					>
						<SwarmBeeTile
							kind="worker"
							color={swarmWorkerColor(worker.dispatchIndex)}
							// A portrait says who it is: a retired bee stands still in its own colour.
							state={state === "retired" ? undefined : state}
							size={TILE}
						/>
					</Portrait>
				);
			})}
		</div>
	);
}

function Portrait({
	id,
	name,
	description,
	state,
	dimmed = false,
	selected,
	onSelect,
	children,
}: {
	readonly id: SwarmMemberId;
	readonly name: string;
	readonly description?: string;
	readonly state?: string;
	readonly dimmed?: boolean;
	readonly selected: boolean;
	readonly onSelect: (id: SwarmMemberId) => void;
	readonly children: ReactNode;
}): JSX.Element {
	return (
		<button
			type="button"
			data-member={id}
			data-state={state}
			title={description}
			aria-label={description}
			aria-pressed={selected}
			onClick={() => onSelect(id)}
			className="group flex w-[58px] shrink-0 flex-col items-center gap-1.5 outline-none"
		>
			<span
				className={cn(
					// 2px clear of the tile, whose own corner is 9px.
					"rounded-[9px] outline-2 outline-offset-2 outline-transparent transition-[outline-color,opacity] group-focus-visible:outline-ring",
					selected ? "outline-primary" : dimmed && "opacity-45 group-hover:opacity-100",
				)}
			>
				{children}
			</span>
			<span
				className={cn(
					"w-full truncate text-center text-[11px] leading-4 transition-colors",
					selected ? "font-medium text-foreground" : "text-muted-foreground group-hover:text-foreground",
				)}
			>
				{name}
			</span>
		</button>
	);
}

/** How one, two or three bees fill the 「全部」 tile: the fewer there are, the larger each one is. */
const HUDDLES = [
	{ size: 40, spots: [{ left: 2, top: 2 }] },
	{
		size: 25,
		spots: [
			{ left: 1, top: 3 },
			{ left: 18, top: 17 },
		],
	},
	{
		size: 18,
		spots: [
			{ left: 4, top: 7 },
			{ left: 22, top: 5 },
			{ left: 13, top: 22 },
		],
	},
] as const;

/** The whole swarm: its first few bees huddled on one neutral tile. */
function SwarmTile({ workers }: { readonly workers: readonly SwarmWorkerView[] }): JSX.Element {
	const shown = workers.slice(0, HUDDLES.length);
	const huddle = HUDDLES[shown.length - 1];
	return (
		<Tile color="var(--foreground)" size={TILE} className="relative !bg-foreground/[0.06]">
			{shown.map((worker, index) => (
				<PixelBee
					key={worker.id}
					kind="worker"
					color={swarmWorkerColor(worker.dispatchIndex)}
					size={huddle?.size}
					className="!absolute"
					style={huddle?.spots[index]}
				/>
			))}
		</Tile>
	);
}
