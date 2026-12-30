import { useVirtualizer } from "@tanstack/react-virtual";
import { cn } from "@astravia-org/ui/utils";
import { type JSX, type MouseEvent, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ScrollFade } from "../shared/ScrollFade";
import { PixelBee } from "./PixelBee";
import { beeTextColor, SWARM_COORDINATOR_COLOR, swarmWorkerColor } from "./pixel-bee-data";
import { SwarmMarkdown } from "./SwarmMarkdown";
import { memberDisplayName, type SwarmLabels } from "./swarm-labels";
import {
	SWARM_COORDINATOR_ID,
	type SwarmCallout,
	type SwarmMemberId,
	type SwarmPostView,
	type SwarmViewModel,
	type SwarmWorkerView,
} from "./swarm-view-model";
import "./swarm.css";

const ESTIMATED_POST_HEIGHT = 64;
/** Rows kept ready past each edge; every row parses its Markdown, so this is what opening the board costs. */
const OVERSCAN_POSTS = 3;
const PIN_BOTTOM_TOLERANCE_PX = 24;
const VIRTUAL_INITIAL_RECT = { width: 400, height: 480 } as const;

export interface SwarmBoardViewProps {
	readonly model: SwarmViewModel;
	readonly labels: SwarmLabels;
	/** A click on a post or on a worker's name: open that worker's session. */
	readonly onOpenWorker: (id: SwarmMemberId) => void;
	readonly className?: string;
}

/** The board: what the members said to each other, oldest first. */
export const SwarmBoardView = memo(function SwarmBoardView({
	model,
	labels,
	onOpenWorker,
	className,
}: SwarmBoardViewProps): JSX.Element {
	const speakers = useSpeakers(model.workers);
	return (
		<div className={cn("swarm-surface flex min-h-0 flex-1 flex-col", className)}>
			<SwarmPostFeed
				posts={model.posts}
				callouts={model.callouts}
				speakers={speakers}
				labels={labels}
				onOpenWorker={onOpenWorker}
			/>
		</div>
	);
});

/** What a post shows of a worker. */
type SwarmSpeaker = Pick<SwarmWorkerView, "id" | "name" | "dispatchIndex" | "hasSession">;
type SwarmSpeakers = ReadonlyMap<SwarmMemberId, SwarmSpeaker>;

/** Keeps its identity while workers only change state, todos or cost: none of that shows on a post. */
function useSpeakers(workers: readonly SwarmWorkerView[]): SwarmSpeakers {
	const previous = useRef<SwarmSpeakers>(new Map());
	const speakers = useMemo(() => {
		const known = previous.current;
		const same =
			known.size === workers.length &&
			workers.every(({ id, name, dispatchIndex, hasSession }) => {
				const speaker = known.get(id);
				return speaker?.name === name && speaker.dispatchIndex === dispatchIndex && speaker.hasSession === hasSession;
			});
		return same
			? known
			: new Map(
					workers.map(({ id, name, dispatchIndex, hasSession }) => [id, { id, name, dispatchIndex, hasSession }]),
				);
	}, [workers]);
	useEffect(() => {
		previous.current = speakers;
	}, [speakers]);
	return speakers;
}

/**
 * For each question post, the targets that have not started on it yet: a member's question to a
 * target stays open (a callout) until the target starts on it, and only the latest such post shows it.
 */
function awaitingTargets(
	posts: readonly SwarmPostView[],
	callouts: readonly SwarmCallout[],
): ReadonlyMap<number, readonly SwarmMemberId[]> {
	const open = new Set(
		callouts.filter((callout) => callout.intent === "question").map((callout) => `${callout.from}\n${callout.to}`),
	);
	const latest = new Map<string, number>();
	if (open.size === 0) return new Map();
	for (const post of posts) {
		if (post.kind !== "message" || post.intent !== "question") continue;
		for (const to of post.to) {
			const key = `${post.from}\n${to}`;
			if (open.has(key)) latest.set(key, post.seq);
		}
	}
	const bySeq = new Map<number, SwarmMemberId[]>();
	for (const [key, seq] of latest) {
		const to = key.slice(key.indexOf("\n") + 1);
		bySeq.set(seq, [...(bySeq.get(seq) ?? []), to]);
	}
	return bySeq;
}

/**
 * Virtualized post stream. While the reader sits at the bottom new posts scroll into view; once they
 * scroll up, new posts collect behind a 「N 条新消息」 button instead of yanking the view.
 */
function SwarmPostFeed({
	posts,
	callouts,
	speakers,
	labels,
	onOpenWorker,
}: {
	readonly posts: readonly SwarmPostView[];
	readonly callouts: readonly SwarmCallout[];
	readonly speakers: SwarmSpeakers;
	readonly labels: SwarmLabels;
	readonly onOpenWorker: (id: SwarmMemberId) => void;
}): JSX.Element {
	const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
	const [expanded, setExpanded] = useState<ReadonlySet<number>>(() => new Set());
	const [unseen, setUnseen] = useState(0);
	const atBottomRef = useRef(true);
	const seenCountRef = useRef(posts.length);
	const awaiting = useMemo(() => awaitingTargets(posts, callouts), [posts, callouts]);

	const virtualizer = useVirtualizer({
		count: posts.length,
		getScrollElement: () => scrollEl,
		estimateSize: () => ESTIMATED_POST_HEIGHT,
		measureElement: (element) => element.getBoundingClientRect().height || ESTIMATED_POST_HEIGHT,
		getItemKey: (index) => posts[index]?.seq ?? index,
		overscan: OVERSCAN_POSTS,
		// The board opens at its newest post; without this the first render lays out the oldest ones and drops them.
		initialOffset: () => Math.max(0, posts.length * ESTIMATED_POST_HEIGHT - VIRTUAL_INITIAL_RECT.height),
		initialRect: VIRTUAL_INITIAL_RECT,
		useFlushSync: false,
	});

	const toggle = useCallback((seq: number) => {
		setExpanded((current) => {
			const next = new Set(current);
			if (!next.delete(seq)) next.add(seq);
			return next;
		});
	}, []);

	const scrollToBottom = useCallback(() => {
		if (posts.length > 0) virtualizer.scrollToIndex(posts.length - 1, { align: "end" });
		atBottomRef.current = true;
		setUnseen(0);
	}, [posts.length, virtualizer]);

	// Start at the newest post.
	// biome-ignore lint/correctness/useExhaustiveDependencies: only once the scroller exists.
	useLayoutEffect(() => {
		if (scrollEl) scrollToBottom();
	}, [scrollEl]);

	useEffect(() => {
		const added = posts.length - seenCountRef.current;
		seenCountRef.current = posts.length;
		if (added <= 0) return;
		if (atBottomRef.current) scrollToBottom();
		else setUnseen((count) => count + added);
	}, [posts.length, scrollToBottom]);

	const onScroll = useCallback((element: HTMLDivElement) => {
		const atBottom = element.scrollHeight - element.scrollTop - element.clientHeight <= PIN_BOTTOM_TOLERANCE_PX;
		atBottomRef.current = atBottom;
		if (atBottom) setUnseen(0);
	}, []);

	if (posts.length === 0) {
		return (
			<div className="flex min-h-0 flex-1 items-center justify-center px-6 text-[12px] text-muted-foreground">
				{labels.emptyBoard}
			</div>
		);
	}

	return (
		<div className="relative flex min-h-0 flex-1 flex-col">
			<ScrollFade
				edges="both"
				fadeSize={20}
				onScrollRef={setScrollEl}
				data-post-feed
				onScroll={(event) => onScroll(event.currentTarget)}
				className="min-h-0 flex-1 overflow-y-auto px-2 pb-3"
				style={{ overflowAnchor: "none" }}
			>
				<div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
					{virtualizer.getVirtualItems().map((row) => {
						const post = posts[row.index]!;
						return (
							<div
								key={row.key}
								data-index={row.index}
								ref={virtualizer.measureElement}
								className={cn("absolute top-0 left-0 w-full", row.index === 0 ? "pt-1" : "pt-2")}
								style={{ transform: `translateY(${row.start}px)` }}
							>
								<SwarmPost
									post={post}
									awaiting={awaiting.get(post.seq) ?? NO_TARGETS}
									speakers={speakers}
									labels={labels}
									onOpenWorker={onOpenWorker}
									expanded={expanded.has(post.seq)}
									onToggle={toggle}
								/>
							</div>
						);
					})}
				</div>
			</ScrollFade>
			{unseen > 0 ? (
				<button
					type="button"
					data-new-posts
					onClick={scrollToBottom}
					className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full bg-popover px-3 py-1 text-[12px] text-popover-foreground shadow-md outline-none transition-transform hover:scale-105 focus-visible:ring-2 focus-visible:ring-ring"
				>
					<span aria-hidden className="icon-[solar--alt-arrow-down-linear] size-3.5" />
					{labels.newPosts(unseen)}
				</button>
			) : null}
		</div>
	);
}

const NO_TARGETS: readonly SwarmMemberId[] = [];

function memberName(id: SwarmMemberId, speakers: SwarmSpeakers, labels: SwarmLabels) {
	if (id === SWARM_COORDINATOR_ID) return labels.coordinator;
	return memberDisplayName(speakers.get(id)?.name ?? id);
}

function mentionName(id: SwarmMemberId, speakers: SwarmSpeakers, labels: SwarmLabels) {
	return id === SWARM_COORDINATOR_ID ? `@${labels.coordinator}` : memberName(id, speakers, labels);
}

/** A member keeps its bee's colour on the board after it retires: the colour says who spoke, not its state. */
function memberColor(id: SwarmMemberId, speakers: SwarmSpeakers): string {
	if (id === SWARM_COORDINATOR_ID) return beeTextColor(SWARM_COORDINATOR_COLOR);
	const worker = speakers.get(id);
	return worker ? beeTextColor(swarmWorkerColor(worker.dispatchIndex)) : "var(--muted-foreground)";
}

const SwarmPost = memo(function SwarmPost({
	post,
	awaiting,
	speakers,
	labels,
	onOpenWorker,
	expanded,
	onToggle,
}: {
	readonly post: SwarmPostView;
	readonly awaiting: readonly SwarmMemberId[];
	readonly speakers: SwarmSpeakers;
	readonly labels: SwarmLabels;
	readonly onOpenWorker: (id: SwarmMemberId) => void;
	readonly expanded: boolean;
	readonly onToggle: (seq: number) => void;
}): JSX.Element {
	if (post.kind === "system") {
		return (
			<div data-post={post.seq} data-system className="py-1.5 pr-2.5 pl-10 text-[12px] text-muted-foreground">
				{labels.system(post.event)}
			</div>
		);
	}
	const fromQueen = post.from === SWARM_COORDINATOR_ID;
	const author = speakers.get(post.from);
	// What a worker said leads to its session; what the queen said, to the first worker she said it to.
	const subject = [post.from, ...post.to].map((id) => speakers.get(id)).find((worker) => worker?.hasSession);
	const openSubject = (event: MouseEvent<HTMLElement>) => {
		// Links, names and 「展开」 inside the post keep their own click, and dragging over text selects it.
		if (!subject || (event.target as Element).closest("a, button") || window.getSelection()?.toString()) return;
		onOpenWorker(subject.id);
	};
	const nameOf = (id: SwarmMemberId, text: string, attributes: Readonly<Record<string, string>>, className: string) => {
		const style = { color: memberColor(id, speakers) };
		return speakers.get(id)?.hasSession ? (
			<button
				key={id}
				type="button"
				{...attributes}
				onClick={() => onOpenWorker(id)}
				className={cn("font-mono outline-none hover:underline focus-visible:underline", className)}
				style={style}
			>
				{text}
			</button>
		) : (
			<span key={id} {...attributes} className={cn("font-mono", className)} style={style}>
				{text}
			</span>
		);
	};
	return (
		// biome-ignore lint/a11y/useKeyWithClickEvents: the names in the header are the keyboard's way in.
		// biome-ignore lint/a11y/noStaticElementInteractions: a larger target for the same action as the names.
		<div
			data-post={post.seq}
			onClick={openSubject}
			className={cn(
				"grid grid-cols-[22px_minmax(0,1fr)] gap-x-2 gap-y-1 rounded-xl px-2.5 py-2 transition-colors hover:bg-foreground/[0.05]",
				subject && "cursor-pointer",
			)}
		>
			<PixelBee
				kind={fromQueen ? "queen" : "worker"}
				color={fromQueen ? SWARM_COORDINATOR_COLOR : swarmWorkerColor(author?.dispatchIndex ?? 0)}
				size={22}
			/>
			<div data-post-header className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-[12px] leading-[22px]">
				{nameOf(post.from, memberName(post.from, speakers, labels), { "data-post-author": "" }, "font-semibold")}
				<span data-intent={post.intent} className="text-muted-foreground">
					{labels.intent[post.intent]}
				</span>
				{post.to.map((id) => nameOf(id, mentionName(id, speakers, labels), { "data-mention": id }, "font-medium"))}
			</div>
			<div className="col-start-2 flex min-w-0 flex-col">
				<SwarmMarkdown text={post.text} labels={labels} expanded={expanded} onToggle={() => onToggle(post.seq)} />
				{awaiting.length > 0 ? (
					<span data-awaiting className="mt-1 text-[11px] text-muted-foreground">
						{labels.awaitingReply(awaiting.map((id) => mentionName(id, speakers, labels)).join(" "))}
					</span>
				) : null}
			</div>
		</div>
	);
});
