import {
	type CSSProperties,
	type JSX,
	type KeyboardEvent,
	type PointerEvent,
	useCallback,
	useEffect,
	useId,
	useLayoutEffect,
	useRef,
	useSyncExternalStore,
} from "react";
import { StageChoiceCard } from "../shared/StageChoiceCard";

export interface NotificationSoundOptionView {
	readonly id: string;
	readonly label: string;
	readonly description: string;
	/** Loudness across the whole cue, one bar each, 0–100. */
	readonly peaks: readonly number[];
	readonly durationMs: number;
}

/** The cue now playing; `key` changes on every play, so replaying the same sound restarts the motion. */
export interface NotificationSoundPlaybackView {
	readonly soundId: string;
	readonly key: number;
}

export interface NotificationSoundStageProps {
	readonly options: readonly NotificationSoundOptionView[];
	readonly soundId: string;
	readonly playback: NotificationSoundPlaybackView | null;
	readonly listLabel: string;
	/** Fired on click, arrow keys, and when a drag comes to rest on another sound. */
	readonly onSelect: (soundId: string) => void;
}

const ITEM_SPACING = 68;
const CARD_HEIGHT = 56;
/** A little extra room above and below the lead. */
const LEAD_GAP = 12;
const ARC_RADIUS = 360;
const ORB_SIZE = 34;
/** Leaves room for the selected card's ring, drawn outside the card. */
const PAD_LEFT = 12;
const DRAG_THRESHOLD = 4;
/** How far a flick carries on after release, in milliseconds of its speed. */
const FLING_MS = 120;
const SETTLE_MS = 320;
const WHEEL_HEIGHT = "min(520px, calc(100vh - 112px))";
/** Below this the wheel and the details no longer fit side by side. */
const NARROW_QUERY = "(max-width: 719px)";

/** [highlight, second light, base]: each sound keeps its own colour so the wheel reads at a glance. */
const ORB_PALETTES: readonly (readonly [string, string, string])[] = [
	["#a5f3fc", "#c4b5fd", "#6366f1"],
	["#fde68a", "#fb923c", "#e11d48"],
	["#bbf7d0", "#22d3ee", "#0284c7"],
	["#fbcfe8", "#f472b6", "#9333ea"],
	["#fef08a", "#4ade80", "#0d9488"],
	["#e0e7ff", "#93c5fd", "#2563eb"],
	["#fed7aa", "#f9a8d4", "#f43f5e"],
	["#d9f99d", "#facc15", "#ea580c"],
];

function paletteAt(index: number): readonly [string, string, string] {
	return ORB_PALETTES[index % ORB_PALETTES.length] as readonly [string, string, string];
}

function subscribeNarrow(onChange: () => void): () => void {
	const query = window.matchMedia?.(NARROW_QUERY);
	query?.addEventListener("change", onChange);
	return () => query?.removeEventListener("change", onChange);
}

function useNarrowViewport(): boolean {
	return useSyncExternalStore(subscribeNarrow, () => window.matchMedia?.(NARROW_QUERY).matches === true);
}

function prefersReducedMotion(): boolean {
	return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

interface DragState {
	readonly pointerId: number;
	readonly startY: number;
	readonly startPosition: number;
	lastY: number;
	lastTime: number;
	/** Items per millisecond; positive moves toward later items. */
	velocity: number;
	active: boolean;
}

/**
 * The stage content of the notification sound picker. Wide windows get a wheel of cards on the left
 * (the selected one in the middle as the lead, the rest curving away to the right and shrinking; drag it
 * or click a card) with the lead's name, description and waveform on the right. Narrow windows get the
 * details on top and a plain grid of cards below.
 */
export function NotificationSoundStage(props: NotificationSoundStageProps): JSX.Element {
	const narrow = useNarrowViewport();
	const descriptionId = useId();
	const leadIndex = Math.max(
		0,
		props.options.findIndex((option) => option.id === props.soundId),
	);
	const lead = props.options[leadIndex];
	const details = lead ? (
		<SoundDetails
			key={lead.id}
			option={lead}
			palette={paletteAt(leadIndex)}
			descriptionId={descriptionId}
			playKey={props.playback?.soundId === lead.id ? props.playback.key : null}
		/>
	) : null;
	const choices = { ...props, leadIndex, descriptionId };
	return narrow ? (
		<div className="flex w-[min(440px,calc(100vw-64px))] flex-col gap-7">
			{details}
			<SoundGrid {...choices} />
		</div>
	) : (
		<div className="flex items-center gap-12">
			<SoundWheel {...choices} />
			{details}
		</div>
	);
}

interface SoundChoicesProps extends NotificationSoundStageProps {
	readonly leadIndex: number;
	/** Points the lead card at the details text. */
	readonly descriptionId: string;
}

/** Arrow keys and Home/End move the selection; `rowStep` is how far up/down goes. */
function moveSelection(
	event: KeyboardEvent<HTMLDivElement>,
	leadIndex: number,
	count: number,
	rowStep: number,
	selectAt: (index: number) => void,
): void {
	const step = { ArrowDown: rowStep, ArrowRight: 1, ArrowUp: -rowStep, ArrowLeft: -1 }[event.key];
	const target =
		step !== undefined ? leadIndex + step : event.key === "Home" ? 0 : event.key === "End" ? count - 1 : null;
	if (target === null) return;
	event.preventDefault();
	selectAt(Math.min(count - 1, Math.max(0, target)));
}

function SoundCard({
	option,
	index,
	selected,
	descriptionId,
	playback,
	cardRef,
	onClick,
	className,
	style,
}: {
	readonly option: NotificationSoundOptionView;
	readonly index: number;
	readonly selected: boolean;
	readonly descriptionId: string;
	readonly playback: NotificationSoundPlaybackView | null;
	readonly cardRef: (node: HTMLButtonElement | null) => void;
	readonly onClick: () => void;
	readonly className: string;
	readonly style?: CSSProperties;
}): JSX.Element {
	return (
		<StageChoiceCard
			ref={cardRef}
			role="radio"
			selected={selected}
			aria-describedby={selected ? descriptionId : undefined}
			tabIndex={selected ? 0 : -1}
			onClick={onClick}
			className={className}
			style={style}
		>
			<SoundOrb palette={paletteAt(index)} playKey={playback?.soundId === option.id ? playback.key : null} />
			<span className="min-w-0 flex-1 truncate text-[14px] font-medium text-foreground">{option.label}</span>
		</StageChoiceCard>
	);
}

/** Narrow windows: two columns of cards, no motion beyond the orbs. */
function SoundGrid({
	options,
	playback,
	listLabel,
	onSelect,
	leadIndex,
	descriptionId,
}: SoundChoicesProps): JSX.Element {
	const cardRefs = useRef<(HTMLButtonElement | null)[]>([]);
	const selectAt = (index: number) => {
		const option = options[index];
		if (!option) return;
		cardRefs.current[index]?.focus({ preventScroll: true });
		onSelect(option.id);
	};
	// biome-ignore lint/correctness/useExhaustiveDependencies: focus the lead once, on open.
	useLayoutEffect(() => {
		cardRefs.current[leadIndex]?.focus({ preventScroll: true });
	}, []);
	return (
		// 选中项的蓝色描边画在卡片外侧，留出余量。
		<div
			role="radiogroup"
			aria-label={listLabel}
			onKeyDown={(event) => moveSelection(event, leadIndex, options.length, 2, selectAt)}
			className="grid grid-cols-2 gap-2.5 p-1"
		>
			{options.map((option, index) => (
				<SoundCard
					key={option.id}
					option={option}
					index={index}
					selected={index === leadIndex}
					descriptionId={descriptionId}
					playback={playback}
					cardRef={(node) => {
						cardRefs.current[index] = node;
					}}
					onClick={() => selectAt(index)}
					className="flex h-14 min-w-0 items-center gap-3 px-3"
				/>
			))}
		</div>
	);
}

/** Wide windows: the arc of cards, moved by dragging or clicking. */
function SoundWheel({
	options,
	playback,
	listLabel,
	onSelect,
	leadIndex,
	descriptionId,
}: SoundChoicesProps): JSX.Element {
	const cardRefs = useRef<(HTMLButtonElement | null)[]>([]);
	/** Which item sits in the middle, fractional while dragging or gliding. */
	const positionRef = useRef(0);
	const targetRef = useRef(0);
	const frameRef = useRef(0);
	const dragRef = useRef<DragState | null>(null);
	const swallowClickRef = useRef(false);
	const lastIndex = options.length - 1;

	const layout = useCallback(() => {
		const position = positionRef.current;
		cardRefs.current.forEach((card, index) => {
			if (!card) return;
			const offset = index - position;
			const distance = Math.abs(offset);
			const y = offset * ITEM_SPACING + Math.sign(offset) * LEAD_GAP * Math.min(1, distance);
			const x = ARC_RADIUS - Math.sqrt(Math.max(0, ARC_RADIUS ** 2 - y ** 2));
			const scale = Math.max(0.6, 1 - 0.1 * Math.min(distance, 1) - 0.07 * Math.max(0, distance - 1));
			const opacity = Math.max(0, 1 - 0.2 * distance);
			card.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${scale})`;
			card.style.opacity = String(opacity);
			card.style.zIndex = String(100 - Math.round(distance * 10));
			card.style.visibility = opacity < 0.05 ? "hidden" : "visible";
		});
	}, []);

	const glideTo = useCallback(
		(target: number) => {
			cancelAnimationFrame(frameRef.current);
			targetRef.current = target;
			const from = positionRef.current;
			if (prefersReducedMotion() || from === target) {
				positionRef.current = target;
				layout();
				return;
			}
			const start = performance.now();
			const step = (now: number) => {
				const progress = Math.min(1, (now - start) / SETTLE_MS);
				positionRef.current = from + (target - from) * (1 - (1 - progress) ** 3);
				layout();
				if (progress < 1) frameRef.current = requestAnimationFrame(step);
			};
			frameRef.current = requestAnimationFrame(step);
		},
		[layout],
	);

	useEffect(() => () => cancelAnimationFrame(frameRef.current), []);

	// Open on the current sound without any travel, and take focus so arrow keys work at once.
	// biome-ignore lint/correctness/useExhaustiveDependencies: only the first placement is instant.
	useLayoutEffect(() => {
		positionRef.current = leadIndex;
		targetRef.current = leadIndex;
		layout();
		cardRefs.current[leadIndex]?.focus({ preventScroll: true });
	}, []);

	// A new lead from a click or a key glides to the middle; a drag has already started that glide.
	useEffect(() => {
		if (targetRef.current !== leadIndex) glideTo(leadIndex);
	}, [leadIndex, glideTo]);

	const selectAt = (index: number) => {
		const option = options[index];
		if (!option) return;
		cardRefs.current[index]?.focus({ preventScroll: true });
		onSelect(option.id);
	};

	const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
		if (event.button !== 0) return;
		cancelAnimationFrame(frameRef.current);
		dragRef.current = {
			pointerId: event.pointerId,
			startY: event.clientY,
			startPosition: positionRef.current,
			lastY: event.clientY,
			lastTime: event.timeStamp,
			velocity: 0,
			active: false,
		};
	};

	const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
		const drag = dragRef.current;
		if (!drag || drag.pointerId !== event.pointerId) return;
		const travelled = event.clientY - drag.startY;
		if (!drag.active) {
			if (Math.abs(travelled) < DRAG_THRESHOLD) return;
			drag.active = true;
			// Capture only once it is a drag, so a plain click still lands on its card.
			event.currentTarget.setPointerCapture(event.pointerId);
		}
		const raw = drag.startPosition - travelled / ITEM_SPACING;
		// Past either end the wheel resists instead of stopping dead.
		positionRef.current = raw < 0 ? raw * 0.35 : raw > lastIndex ? lastIndex + (raw - lastIndex) * 0.35 : raw;
		const elapsed = event.timeStamp - drag.lastTime;
		if (elapsed > 0) drag.velocity = (drag.lastY - event.clientY) / ITEM_SPACING / elapsed;
		drag.lastY = event.clientY;
		drag.lastTime = event.timeStamp;
		layout();
	};

	const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => {
		const drag = dragRef.current;
		if (!drag || drag.pointerId !== event.pointerId) return;
		dragRef.current = null;
		if (!drag.active) return;
		// The click that follows a drag must not select the card under the pointer.
		swallowClickRef.current = true;
		setTimeout(() => {
			swallowClickRef.current = false;
		}, 0);
		const target = Math.min(
			lastIndex,
			Math.max(0, Math.round(positionRef.current + drag.velocity * FLING_MS)),
		);
		glideTo(target);
		const option = options[target];
		if (option && target !== leadIndex) {
			cardRefs.current[target]?.focus({ preventScroll: true });
			onSelect(option.id);
		}
	};

	return (
		<div
				role="radiogroup"
				aria-label={listLabel}
				onPointerDown={onPointerDown}
				onPointerMove={onPointerMove}
				onPointerUp={onPointerEnd}
				onPointerCancel={onPointerEnd}
				onClickCapture={(event) => {
					if (!swallowClickRef.current) return;
					swallowClickRef.current = false;
					event.preventDefault();
					event.stopPropagation();
				}}
				onKeyDown={(event) => moveSelection(event, leadIndex, options.length, 1, selectAt)}
				className="relative w-[min(340px,calc(100vw-64px))] cursor-grab touch-none select-none overflow-hidden [mask-image:linear-gradient(to_bottom,transparent,black_20%,black_80%,transparent)] active:cursor-grabbing"
				style={{ height: WHEEL_HEIGHT }}
			>
			{options.map((option, index) => (
				<SoundCard
					key={option.id}
					option={option}
					index={index}
					selected={index === leadIndex}
					descriptionId={descriptionId}
					playback={playback}
					cardRef={(node) => {
						cardRefs.current[index] = node;
					}}
					onClick={() => selectAt(index)}
					className="absolute top-1/2 flex w-[200px] items-center gap-3 px-3 will-change-transform"
					style={{
						left: PAD_LEFT,
						height: CARD_HEIGHT,
						marginTop: -CARD_HEIGHT / 2,
						transformOrigin: "left center",
					}}
				/>
			))}
		</div>
	);
}

/** The lead's name, description and waveform, shown apart from the cards. */
function SoundDetails({
	option,
	palette,
	descriptionId,
	playKey,
}: {
	readonly option: NotificationSoundOptionView;
	readonly palette: readonly [string, string, string];
	readonly descriptionId: string;
	readonly playKey: number | null;
}): JSX.Element {
	return (
		<div className="w-[260px] max-w-full animate-in fade-in-0 slide-in-from-bottom-1 duration-300 motion-reduce:animate-none">
			<p className="text-[22px] font-semibold leading-tight text-foreground">{option.label}</p>
			<p id={descriptionId} className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
				{option.description}
			</p>
			<SoundWaveform peaks={option.peaks} durationMs={option.durationMs} palette={palette} playKey={playKey} />
		</div>
	);
}

/** A soft, diffuse ball of colour; it swirls and breathes while its sound plays. */
function SoundOrb({
	palette,
	playKey,
}: {
	readonly palette: readonly [string, string, string];
	readonly playKey: number | null;
}): JSX.Element {
	const [light, second, base] = palette;
	const bodyRef = useRef<HTMLSpanElement>(null);
	const swirlRef = useRef<HTMLSpanElement>(null);

	useEffect(() => {
		const body = bodyRef.current;
		const swirl = swirlRef.current;
		if (playKey === null || !body || !swirl || prefersReducedMotion()) return;
		const animations = [
			swirl.animate([{ transform: "rotate(0turn)" }, { transform: "rotate(1turn)" }], {
				duration: 1400,
				iterations: Number.POSITIVE_INFINITY,
			}),
			body.animate(
				[
					{ transform: "scale(1)", boxShadow: `0 0 14px -4px ${light}` },
					{ transform: "scale(1.14)", boxShadow: `0 0 26px 2px ${second}` },
					{ transform: "scale(1)", boxShadow: `0 0 14px -4px ${light}` },
				],
				{ duration: 520, iterations: Number.POSITIVE_INFINITY, easing: "ease-in-out" },
			),
		];
		return () => {
			for (const animation of animations) animation.cancel();
		};
	}, [playKey, light, second]);

	return (
		<span
			ref={bodyRef}
			aria-hidden
			className="relative block shrink-0 overflow-hidden rounded-full"
			style={{ width: ORB_SIZE, height: ORB_SIZE, background: base, boxShadow: `0 0 14px -4px ${light}` }}
		>
			<span
				ref={swirlRef}
				className="absolute -inset-1/4"
				style={{
					background: `radial-gradient(circle at 30% 30%, ${light} 0%, transparent 45%), radial-gradient(circle at 72% 68%, ${second} 0%, transparent 50%)`,
				}}
			/>
			<span
				className="absolute inset-0 rounded-full"
				style={{ background: "radial-gradient(circle at 34% 26%, rgba(255,255,255,0.55), transparent 42%)" }}
			/>
		</span>
	);
}

/** The lead's loudness bars; while it plays, colour sweeps across them in step with the sound. */
function SoundWaveform({
	peaks,
	durationMs,
	palette,
	playKey,
}: {
	readonly peaks: readonly number[];
	readonly durationMs: number;
	readonly palette: readonly [string, string, string];
	readonly playKey: number | null;
}): JSX.Element {
	const sweepRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const sweep = sweepRef.current;
		if (playKey === null || !sweep) return;
		const reveal = sweep.animate([{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0% 0 0)" }], {
			duration: prefersReducedMotion() ? 0 : durationMs,
			easing: "linear",
			fill: "forwards",
		});
		let fade: Animation | null = null;
		void reveal.finished.then(
			() => {
				fade = sweep.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 500, delay: 250, fill: "forwards" });
			},
			() => undefined,
		);
		return () => {
			reveal.cancel();
			fade?.cancel();
		};
	}, [playKey, durationMs]);

	const bars = (fill: string) =>
		peaks.map((peak, index) => (
			<span
				// biome-ignore lint/suspicious/noArrayIndexKey: bars are a fixed-length, positional series.
				key={index}
				className="min-w-0 flex-1 rounded-full"
				style={{ height: `${Math.max(8, peak)}%`, background: fill }}
			/>
		));

	return (
		<div aria-hidden className="relative mt-6 h-12 w-full">
			<div className="absolute inset-0 flex items-center gap-[2px] text-muted-foreground/30">
				{bars("currentColor")}
			</div>
			<div
				ref={sweepRef}
				className="absolute inset-0 flex items-center gap-[2px]"
				style={{ clipPath: "inset(0 100% 0 0)" }}
			>
				{bars(`linear-gradient(to top, ${palette[2]}, ${palette[1]})`)}
			</div>
		</div>
	);
}
