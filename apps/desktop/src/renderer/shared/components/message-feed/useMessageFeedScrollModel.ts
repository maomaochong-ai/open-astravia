import { RESIZING_ATTRIBUTE, RESIZING_PINNED } from "@astravia-org/theme-ui/layout";
import { getStreamingMotion } from "@astravia-org/theme-ui/shared/streaming-motion";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { FollowOutput, IndexLocationWithAlign, StateSnapshot, VirtuosoHandle } from "react-virtuoso";
import { isWindowResizing, onWindowResizeEnd } from "../../lib/window-resize";
import { attachScrollbarPresence } from "./scrollbar-presence";
import { createTailClimb, type TailClimb } from "./tail-climb";
import { createTailStage, MESSAGE_FEED_LIST_SELECTOR, measureExtent, type TailStage } from "./tail-stage";

/**
 * classic 动效下跟随底部的滑动时间常数（smooth 见 tail-climb）：剩余距离按 e^(-t/τ) 衰减，一行（约 24px）的增长约 200ms 滑完。
 * 按时间而不是按帧算，120Hz 与 60Hz 屏上速度一致。
 */
const GLIDE_TIME_CONSTANT_MS = 60;
/** 滑动最多每秒约 60 次推进：120Hz 屏上隔帧推进，出帧减半、肉眼仍是连续的。 */
const MIN_GLIDE_FRAME_MS = 15;
/** 首帧或长时间未推进时按这个间隔计步，避免一次跨太远。 */
const DEFAULT_GLIDE_FRAME_MS = 16;
const MAX_GLIDE_FRAME_MS = 100;
/** 发送消息、回复结束之后，继续用滑动跟随这么久：等回复开始，或等收尾内容（操作栏等）长完。 */
const GLIDE_HOLD_MS = 1200;
/** 发送时离底部超过一屏：先跳到离底部这么多屏的地方，再滑完剩下的。 */
const SEND_GLIDE_VIEWPORTS = 0.6;
const MAX_CACHED_FEED_STATES = 24;
const SCROLL_SETTLE_DELAY_MS = 180;
/**
 * 用户滚轮刚动过的这一小段时间里不代他写 scrollTop。
 *
 * 自动贴底与浏览器自身的滚轮滚动叠在一起时两者各走一段：滚轮推一下、贴底又拉回去，
 * 手感就是「拉扯」。这段时间交给滚轮自己跑；用户明确要求回到最新（滚到底、点箭头）
 * 或手停下后（滚动定格）再恢复跟随。
 */
const WHEEL_QUIET_MS = 140;
const SCROLL_TO_BOTTOM_VISIBILITY_THRESHOLD_PX = 500;
/** 展开或收起后守住那一行这么久：盖过 200ms 的高度动画和虚拟列表随后的重测。 */
const HOLD_ROW_MS = 300;
/** 收起后离底部不到这么远，就当读者回到了末尾；与 Virtuoso 的 atBottomThreshold 一致。 */
const AT_BOTTOM_THRESHOLD_PX = 80;
const INITIAL_TAIL_LOCATION: IndexLocationWithAlign = { index: "LAST", align: "end" };

interface CachedFeedState {
	readonly itemIdentity: string | null;
	readonly itemCount: number;
	readonly snapshot: StateSnapshot;
}

interface InitialViewportSelection {
	readonly resetKey: string | null | undefined;
	readonly snapshot?: StateSnapshot;
	readonly initialTopMostItemIndex?: IndexLocationWithAlign | number;
}

const feedStateCache = new Map<string, CachedFeedState>();

function readCachedFeedState(
	key: string | null | undefined,
	itemCount: number,
	itemIdentity: string | null,
): StateSnapshot | undefined {
	if (!key || itemCount === 0) return undefined;
	const cached = feedStateCache.get(key);
	return cached?.itemCount === itemCount && cached.itemIdentity === itemIdentity ? cached.snapshot : undefined;
}

function cacheFeedState(
	key: string | null | undefined,
	itemCount: number,
	itemIdentity: string | null,
	snapshot: StateSnapshot,
): void {
	if (!key || itemCount === 0) return;
	feedStateCache.delete(key);
	feedStateCache.set(key, {
		itemIdentity,
		itemCount,
		snapshot: {
			scrollTop: snapshot.scrollTop,
			ranges: snapshot.ranges.map((range) => ({ ...range })),
		},
	});
	while (feedStateCache.size > MAX_CACHED_FEED_STATES) {
		const oldestKey = feedStateCache.keys().next().value;
		if (oldestKey === undefined) break;
		feedStateCache.delete(oldestKey);
	}
}

function getItemIdentity<T>(items: readonly T[], getItemKey?: (item: T) => string | null): string | null {
	if (!getItemKey || items.length === 0) return null;
	const first = getItemKey(items[0]);
	const last = getItemKey(items[items.length - 1]);
	return `${items.length}:${first ?? ""}:${last ?? ""}`;
}

/**
 * 这次追加在末尾的条目。发送时用户消息常与等待中的回复一起到达，只看最后一条会认不出来；
 * 原来的末尾不在原位说明是补历史或换内容，只认最后一条。
 */
function appendedItems<T>(
	items: readonly T[],
	previousCount: number,
	previousLastKey: string | null,
	getItemKey?: (item: T) => string | null,
): readonly T[] {
	if (items.length <= previousCount) return [];
	const anchor = items[previousCount - 1];
	const kept = previousLastKey !== null && anchor !== undefined && (getItemKey?.(anchor) ?? null) === previousLastKey;
	return items.slice(kept ? previousCount : -1);
}

/** 本帧应滑过的距离：时间衰减，至少 1px（不足 1px 时直接到位），避免尾巴拖很久。 */
function getGlideStep(diff: number, elapsedMs: number): number {
	const eased = diff * (1 - Math.exp(-elapsedMs / GLIDE_TIME_CONSTANT_MS));
	return Math.min(diff, Math.max(1, eased));
}

/**
 * 发送消息时，上一条回复可能同时收起前面的内容。记住它的底边：它上方变矮多少，滚动位置就跟着退多少，
 * 结论留在眼前原处，只有新消息滑进来。
 */
interface SendAnchor {
	readonly row: Element;
	/** 底边在内容里的位置。 */
	bottom: number;
	/** 发送那一刻的滚动位置。 */
	readonly top: number;
	/** 已接管滚动位置。 */
	engaged: boolean;
}

function contentBottom(scroller: HTMLElement, row: Element, scrollTop: number): number {
	return row.getBoundingClientRect().bottom - scroller.getBoundingClientRect().top + scrollTop;
}

function captureSendAnchor(scroller: HTMLElement | null): SendAnchor | null {
	const row = scroller?.querySelector(MESSAGE_FEED_LIST_SELECTOR)?.lastElementChild;
	if (!scroller || !row) return null;
	const top = scroller.scrollTop;
	return { row, bottom: contentBottom(scroller, row, top), top, engaged: false };
}

/** Applies `change` (opening or closing the row `trigger` belongs to) without the row moving on screen. */
export type ToggleInPlace = (trigger: HTMLElement, opening: boolean, change: () => void) => void;

export interface MessageFeedScrollModel {
	readonly toggleInPlace: ToggleInPlace;
	readonly followOutput: FollowOutput;
	readonly initialTopMostItemIndex?: IndexLocationWithAlign | number;
	readonly onAtBottomChange: (atBottom: boolean) => void;
	readonly onTotalListHeightChange: (height: number) => void;
	readonly scrollerElement: HTMLElement | null;
	readonly scrollerRef: (element: HTMLElement | Window | null) => void;
	readonly scrollToBottom: () => void;
	readonly scrollToItem: (index: number) => void;
	readonly showScrollToBottom: boolean;
	readonly virtuosoRef: React.RefObject<VirtuosoHandle | null>;
	readonly restoreStateFrom?: StateSnapshot;
}

export interface MessageFeedScrollModelInput<T> {
	readonly active: boolean;
	readonly items: readonly T[];
	readonly resetKey?: string | null;
	readonly layoutResizing?: boolean;
	readonly initialTargetKey?: string | null;
	readonly getItemKey?: (item: T) => string | null;
	readonly onInitialTargetHandled?: () => void;
	readonly shouldFollowOnAppend?: (item: T) => boolean;
}

/** Feed viewport mechanics with no message schema, global store or product policy. */
export function useMessageFeedScrollModel<T>({
	active,
	items,
	resetKey,
	layoutResizing = false,
	initialTargetKey,
	getItemKey,
	onInitialTargetHandled,
	shouldFollowOnAppend,
}: MessageFeedScrollModelInput<T>): MessageFeedScrollModel {
	const virtuosoRef = useRef<VirtuosoHandle>(null);
	const itemIdentity = getItemIdentity(items, getItemKey);
	const initialViewportSelectionRef = useRef<InitialViewportSelection | null>(null);
	const pendingInitialTailRef = useRef(false);
	const previousSelection = initialViewportSelectionRef.current;
	const resetKeyChanged = previousSelection !== null && previousSelection.resetKey !== resetKey;
	let selection = previousSelection;
	if (selection === null || resetKeyChanged) {
		// Virtuoso 的 restoreStateFrom 是初始化输入。会话先以空列表挂载、随后再补齐历史时，
		// 不应在中途注入旧快照或改写初始索引，否则会覆盖正在进行的底部定位。
		const snapshot = readCachedFeedState(resetKey, items.length, itemIdentity);
		selection = {
			resetKey,
			snapshot,
			initialTopMostItemIndex: snapshot === undefined ? INITIAL_TAIL_LOCATION : undefined,
		};
		initialViewportSelectionRef.current = selection;
		// initialTopMostItemIndex 只在挂载那一刻生效：切换会话时列表可能仍是上一会话的 items，
		// 新会话历史随后替换进来时不会再次挂载 Virtuoso，必须补一次尾部落地。
		pendingInitialTailRef.current =
			snapshot === undefined && !initialTargetKey && (items.length === 0 || resetKeyChanged);
	}
	const { initialTopMostItemIndex, snapshot: restoreStateFrom } = selection;
	const scrollerElementRef = useRef<HTMLElement | null>(null);
	const [scrollerElement, setScrollerElement] = useState<HTMLElement | null>(null);
	const [scrollToBottomVisibilityState, setScrollToBottomVisibilityState] = useState(() => ({
		resetKey,
		visible: false,
	}));
	const showScrollToBottom =
		scrollToBottomVisibilityState.resetKey === resetKey && scrollToBottomVisibilityState.visible;
	const layoutResizingRef = useRef(layoutResizing);
	const previousLayoutResizingRef = useRef(layoutResizing);
	layoutResizingRef.current = layoutResizing;
	const shouldInitiallyFollowBottom = !initialTargetKey && restoreStateFrom === undefined;
	const [followOutputState, setFollowOutputState] = useState(() => ({
		resetKey,
		enabled: shouldInitiallyFollowBottom,
	}));
	const followOutputEnabled =
		followOutputState.resetKey === resetKey ? followOutputState.enabled : shouldInitiallyFollowBottom;
	const shouldFollowBottomRef = useRef(followOutputEnabled);
	shouldFollowBottomRef.current = followOutputEnabled;
	const lerpAnimationFrameRef = useRef<number | null>(null);
	const snapAnimationFrameRef = useRef<number | null>(null);
	const visibilityAnimationFrameRef = useRef<number | null>(null);
	const lastGlideAtRef = useRef<number | null>(null);
	const lastTouchYRef = useRef<number | null>(null);
	const lastScrollTopRef = useRef(0);
	const pointerScrollingRef = useRef(false);
	const browsingHistoryRef = useRef(!shouldInitiallyFollowBottom);
	const lastUserScrollDirectionRef = useRef<"up" | "down" | null>(null);
	const wheelGestureRef = useRef(false);
	const wheelQuietTimerRef = useRef<number | null>(null);
	// 流式期间滑动跟随；刚发出消息、回复刚结束时也继续滑，不瞬间跳到底。
	// 切换必须在当次渲染就生效：Virtuoso 在子组件的布局效果里就会按 followOutput 贴底。
	const lastItem = items.at(-1);
	const lastKey = lastItem === undefined ? null : (getItemKey?.(lastItem) ?? null);
	const previousFeedRef = useRef({ resetKey, active, itemCount: items.length, lastKey });
	const previousFeed = previousFeedRef.current;
	const sameFeed = previousFeed.resetKey === resetKey;
	const sentNow =
		sameFeed &&
		previousFeed.itemCount > 0 &&
		shouldFollowOnAppend !== undefined &&
		appendedItems(items, previousFeed.itemCount, previousFeed.lastKey, getItemKey).some(shouldFollowOnAppend);
	const endedNow = sameFeed && previousFeed.active && !active;
	const [glideHoldKey, setGlideHoldKey] = useState<{ readonly resetKey: string | null | undefined } | null>(null);
	const glideHoldTimerRef = useRef<number | null>(null);
	const gliding =
		active ||
		(getStreamingMotion() === "smooth" &&
			(sentNow || endedNow || (glideHoldKey !== null && glideHoldKey.resetKey === resetKey)));
	const sendAnchorRef = useRef<SendAnchor | null>(null);
	if (sentNow && getStreamingMotion() === "smooth" && !sendAnchorRef.current) {
		// 必须在渲染时量：布局效果里 Virtuoso 可能已经换上了新内容。
		sendAnchorRef.current = captureSendAnchor(scrollerElementRef.current);
	}
	const activeRef = useRef(active);
	activeRef.current = active;
	const glidingRef = useRef(gliding);
	glidingRef.current = gliding;
	const sendGlideRef = useRef(false);
	useLayoutEffect(() => {
		previousFeedRef.current = { resetKey, active, itemCount: items.length, lastKey };
		if (sentNow) sendGlideRef.current = true;
		if (!sentNow && !endedNow) return;
		if (glideHoldTimerRef.current !== null) window.clearTimeout(glideHoldTimerRef.current);
		setGlideHoldKey({ resetKey });
		glideHoldTimerRef.current = window.setTimeout(() => {
			glideHoldTimerRef.current = null;
			sendGlideRef.current = false;
			sendAnchorRef.current = null;
			setGlideHoldKey(null);
		}, GLIDE_HOLD_MS);
	});
	useEffect(
		() => () => {
			if (glideHoldTimerRef.current !== null) window.clearTimeout(glideHoldTimerRef.current);
		},
		[],
	);
	const climbRef = useRef<TailClimb | null>(null);
	/** 上次写入的 scrollTop；与实际值不符说明位置被用户或虚拟列表改过，从实际位置重新起步。 */
	const writtenScrollTopRef = useRef<number | null>(null);
	const stageRef = useRef<TailStage>(null as unknown as TailStage);
	stageRef.current ??= createTailStage();
	const skipNextLerpRef = useRef(false);
	const scrollSettleTimerRef = useRef<number | null>(null);
	const interactionResetKeyRef = useRef(resetKey);
	if (interactionResetKeyRef.current !== resetKey) {
		interactionResetKeyRef.current = resetKey;
		browsingHistoryRef.current = !shouldInitiallyFollowBottom;
		lastUserScrollDirectionRef.current = null;
		pointerScrollingRef.current = false;
	}
	const stateKeyRef = useRef(resetKey);
	const stateItemCountRef = useRef(items.length);
	const stateItemIdentityRef = useRef(itemIdentity);
	stateKeyRef.current = resetKey;
	stateItemCountRef.current = items.length;
	stateItemIdentityRef.current = itemIdentity;
	const setShouldFollowBottom = useCallback((shouldFollow: boolean) => {
		shouldFollowBottomRef.current = shouldFollow;
		const currentResetKey = stateKeyRef.current;
		setFollowOutputState((current) =>
			current.resetKey === currentResetKey && current.enabled === shouldFollow
				? current
				: { resetKey: currentResetKey, enabled: shouldFollow },
		);
	}, []);
	// Only a position the reader chose is remembered. While the feed follows its tail the
	// viewport may be anywhere on the way to the bottom (estimated heights, content still
	// measuring); remembering that would bring the feed back mid-way with following off.
	const captureState = useCallback(() => {
		const key = stateKeyRef.current;
		const itemCount = stateItemCountRef.current;
		const identity = stateItemIdentityRef.current;
		if (!key || itemCount === 0) return;
		if (shouldFollowBottomRef.current) {
			feedStateCache.delete(key);
			return;
		}
		const handle = virtuosoRef.current;
		if (!handle || typeof handle.getState !== "function") return;
		handle.getState((snapshot) => cacheFeedState(key, itemCount, identity, snapshot));
	}, []);
	const updateScrollToBottomVisibility = useCallback(() => {
		visibilityAnimationFrameRef.current = null;
		const element = scrollerElementRef.current;
		const visible = element
			? element.scrollHeight - element.clientHeight - element.scrollTop > SCROLL_TO_BOTTOM_VISIBILITY_THRESHOLD_PX
			: false;
		const currentResetKey = stateKeyRef.current;
		setScrollToBottomVisibilityState((current) =>
			current.resetKey === currentResetKey && current.visible === visible
				? current
				: { resetKey: currentResetKey, visible },
		);
	}, []);
	const scheduleScrollToBottomVisibilityUpdate = useCallback(() => {
		if (visibilityAnimationFrameRef.current !== null) return;
		visibilityAnimationFrameRef.current = requestAnimationFrame(updateScrollToBottomVisibility);
	}, [updateScrollToBottomVisibility]);

	/** 当前内容总高度与追赶它的平滑高度；视口被别处滚动过时，从实际位置重新起步。 */
	const syncClimb = useCallback((element: HTMLElement) => {
		const extent = measureExtent(element);
		climbRef.current ??= createTailClimb(extent);
		const climb = climbRef.current;
		const anchor = sendAnchorRef.current;
		if (anchor?.row.isConnected) {
			if (!anchor.engaged) {
				anchor.engaged = true;
				if (writtenScrollTopRef.current === null || Math.abs(anchor.top - writtenScrollTopRef.current) > 1) {
					climb.moveTo(anchor.top + element.clientHeight);
				}
			}
			const bottom = contentBottom(element, anchor.row, element.scrollTop);
			climb.moveTo(climb.position() + bottom - anchor.bottom);
			anchor.bottom = bottom;
			// 上方变矮时浏览器会夹住滚动位置，Virtuoso 也会按它的估算再修正一次：这段时间只认这里算出的位置。
			const top = Math.max(0, Math.round(climb.position() - element.clientHeight));
			if (Math.abs(element.scrollTop - top) > 0.5) element.scrollTop = top;
			writtenScrollTopRef.current = element.scrollTop;
		}
		const actual = element.scrollTop;
		const overflows = extent > element.clientHeight;
		if (overflows && (writtenScrollTopRef.current === null || Math.abs(actual - writtenScrollTopRef.current) > 1)) {
			climb.moveTo(actual + element.clientHeight);
			writtenScrollTopRef.current = actual;
		} else if (!overflows && !glidingRef.current) {
			climb.moveTo(extent);
		}
		return { climb, extent };
	}, []);

	const tickLerp = useCallback(
		(now: number) => {
			const element = scrollerElementRef.current;
			if (!element || !shouldFollowBottomRef.current) {
				stageRef.current.clear();
				lerpAnimationFrameRef.current = null;
				lastGlideAtRef.current = null;
				return;
			}
			if (wheelGestureRef.current) {
				// 滚轮刚推过：让原生滚动先走完这一段，只保持跟随意图，不写 scrollTop。
				lastGlideAtRef.current = null;
				lerpAnimationFrameRef.current = requestAnimationFrame(tickLerp);
				return;
			}
			if (getStreamingMotion() === "smooth") {
				const { climb, extent } = syncClimb(element);
				const viewport = element.clientHeight;
				if (glidingRef.current && extent - climb.position() > viewport) {
					// 超过一屏不拖长动画：流式中直接贴底；刚发送时先跳近，留最后一段滑过去。
					climb.moveTo(sendGlideRef.current ? extent - viewport * SEND_GLIDE_VIEWPORTS : extent);
				}
				const settled = climb.step(now, extent, !activeRef.current && !sendGlideRef.current);
				// 只在跨过一个物理像素时才写：慢速上升时高刷屏不会白出帧。
				const ratio = window.devicePixelRatio || 1;
				const shown = Math.round(climb.position() * ratio) / ratio;
				const next = Math.max(0, Math.round(shown - viewport));
				if (next !== element.scrollTop) element.scrollTop = next;
				// 浏览器会把滚动位置取整、夹住：补偿量按实际生效的位置算，两者差半像素标签就会抖。
				const applied = element.scrollTop;
				writtenScrollTopRef.current = applied;
				// 停稳后、下一行到来前也保留不足一像素的补偿，否则标签会在停下和起步时各跳一下。
				if (glidingRef.current && (!settled || (activeRef.current && applied > 0))) {
					stageRef.current.apply(element, extent - (applied > 0 ? applied + viewport : shown));
				} else stageRef.current.clear();
				if (settled) {
					climb.rest();
					sendGlideRef.current = false;
					lerpAnimationFrameRef.current = null;
				} else {
					lerpAnimationFrameRef.current = requestAnimationFrame(tickLerp);
				}
				return;
			}
			const lastGlideAt = lastGlideAtRef.current;
			if (lastGlideAt !== null && now - lastGlideAt < MIN_GLIDE_FRAME_MS) {
				lerpAnimationFrameRef.current = requestAnimationFrame(tickLerp);
				return;
			}
			const elapsed =
				lastGlideAt === null
					? DEFAULT_GLIDE_FRAME_MS
					: Math.min(MAX_GLIDE_FRAME_MS, Math.max(0, now - lastGlideAt));
			const target = Math.max(0, element.scrollHeight - element.clientHeight);
			const diff = target - element.scrollTop;
			if (glidingRef.current && diff > element.clientHeight) {
				// 流式中一次长出超过一屏（切回会话、展开大块结果）：直接贴底，不拖长动画。
				element.scrollTop = target;
				lastGlideAtRef.current = null;
				lerpAnimationFrameRef.current = null;
				return;
			}
			if (diff > 0.5) {
				lastGlideAtRef.current = now;
				element.scrollTop += getGlideStep(diff, elapsed);
				lerpAnimationFrameRef.current = requestAnimationFrame(tickLerp);
			} else {
				lastGlideAtRef.current = null;
				lerpAnimationFrameRef.current = null;
			}
		},
		[syncClimb],
	);

	const startFollowingBottom = useCallback(() => {
		if (lerpAnimationFrameRef.current === null) {
			lastGlideAtRef.current = null;
			lerpAnimationFrameRef.current = requestAnimationFrame(tickLerp);
		}
	}, [tickLerp]);

	const clearWheelGesture = useCallback(() => {
		wheelGestureRef.current = false;
		if (wheelQuietTimerRef.current !== null) {
			window.clearTimeout(wheelQuietTimerRef.current);
			wheelQuietTimerRef.current = null;
		}
	}, []);
	const stopFollowingBottom = useCallback(() => {
		browsingHistoryRef.current = true;
		setShouldFollowBottom(false);
		lastGlideAtRef.current = null;
		climbRef.current?.rest();
		stageRef.current.clear();
		sendGlideRef.current = false;
		sendAnchorRef.current = null;
		if (lerpAnimationFrameRef.current !== null) {
			cancelAnimationFrame(lerpAnimationFrameRef.current);
			lerpAnimationFrameRef.current = null;
		}
	}, [setShouldFollowBottom]);

	const releaseRowRef = useRef<(() => void) | null>(null);
	const releaseRow = useCallback(() => {
		releaseRowRef.current?.();
		releaseRowRef.current = null;
	}, []);
	const toggleInPlace = useCallback<ToggleInPlace>(
		(trigger, opening, change) => {
			releaseRow();
			// 展开是为了看过程：先停下跟随，否则多出来的内容会把读者直接带到底部。
			if (opening) {
				lastUserScrollDirectionRef.current = null;
				stopFollowingBottom();
			}
			const scroller = scrollerElementRef.current;
			// 标题行可能正吸在顶部，量它自己得不到真实位置：以所在的块为准，对齐到标题此刻显示的地方。
			const row = trigger.closest("[data-progress-group-sticky]")?.parentElement ?? trigger;
			const top = trigger.getBoundingClientRect().top;
			flushSync(change);
			if (!scroller || shouldFollowBottomRef.current) return;
			const hold = () => {
				if (!row.isConnected) return;
				const moved = row.getBoundingClientRect().top - top;
				if (Math.abs(moved) > 0.5) scroller.scrollTop += moved;
			};
			hold();
			// Virtuoso 重测后可能按自己的估算再滚一次。这个观察器建得比它晚，同一帧里在它之后、绘制之前执行。
			const observer = new ResizeObserver(hold);
			const list = scroller.querySelector(MESSAGE_FEED_LIST_SELECTOR);
			if (list) observer.observe(list);
			const timer = window.setTimeout(() => {
				releaseRow();
				const remaining = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
				if (opening || remaining > AT_BOTTOM_THRESHOLD_PX) return;
				browsingHistoryRef.current = false;
				setShouldFollowBottom(true);
				startFollowingBottom();
			}, HOLD_ROW_MS);
			releaseRowRef.current = () => {
				window.clearTimeout(timer);
				observer.disconnect();
			};
		},
		[releaseRow, setShouldFollowBottom, startFollowingBottom, stopFollowingBottom],
	);
	useEffect(() => releaseRow, [releaseRow]);

	const onAtBottomChange = useCallback(
		(atBottom: boolean) => {
			if (!atBottom) return;
			if (browsingHistoryRef.current && lastUserScrollDirectionRef.current !== "down") return;
			browsingHistoryRef.current = false;
			lastUserScrollDirectionRef.current = null;
			setShouldFollowBottom(true);
			startFollowingBottom();
		},
		[setShouldFollowBottom, startFollowingBottom],
	);
	const scrollToItem = useCallback(
		(index: number) => {
			clearWheelGesture();
			stopFollowingBottom();
			skipNextLerpRef.current = true;
			virtuosoRef.current?.scrollToIndex({ index, align: "start", behavior: "smooth" });
		},
		[clearWheelGesture, stopFollowingBottom],
	);
	const scrollToBottom = useCallback(() => {
		// 用户主动要求回到最新：立刻恢复跟随，不等滚轮窗口到期。
		clearWheelGesture();
		browsingHistoryRef.current = false;
		lastUserScrollDirectionRef.current = null;
		setShouldFollowBottom(true);
		virtuosoRef.current?.scrollToIndex({ index: "LAST", align: "end", behavior: "smooth" });
	}, [clearWheelGesture, setShouldFollowBottom]);

	const onWheel = useCallback(
		(event: WheelEvent) => {
			releaseRow();
			// 手势窗口用定时器结束
			wheelGestureRef.current = true;
			if (wheelQuietTimerRef.current !== null) window.clearTimeout(wheelQuietTimerRef.current);
			wheelQuietTimerRef.current = window.setTimeout(() => {
				wheelQuietTimerRef.current = null;
				wheelGestureRef.current = false;
			}, WHEEL_QUIET_MS);
			if (event.deltaY < 0) {
				lastUserScrollDirectionRef.current = "up";
				stopFollowingBottom();
			} else if (event.deltaY > 0) {
				lastUserScrollDirectionRef.current = "down";
			}
		},
		[releaseRow, stopFollowingBottom],
	);
	const onTouchStart = useCallback(
		(event: TouchEvent) => {
			releaseRow();
			lastTouchYRef.current = event.touches[0]?.clientY ?? null;
		},
		[releaseRow],
	);
	const onTouchMove = useCallback(
		(event: TouchEvent) => {
			const y = event.touches[0]?.clientY;
			if (y == null) return;
			const last = lastTouchYRef.current;
			lastTouchYRef.current = y;
			if (last != null && y > last) {
				lastUserScrollDirectionRef.current = "up";
				stopFollowingBottom();
			} else if (last != null && y < last) {
				lastUserScrollDirectionRef.current = "down";
			}
		},
		[stopFollowingBottom],
	);
	const onPointerDown = useCallback(
		(event: PointerEvent) => {
			if (event.button !== 0) return;
			releaseRow();
			pointerScrollingRef.current = true;
			lastScrollTopRef.current = scrollerElementRef.current?.scrollTop ?? 0;
		},
		[releaseRow],
	);
	const onPointerEnd = useCallback(() => {
		pointerScrollingRef.current = false;
	}, []);
	const settleScroll = useCallback(() => {
		// 手停下来了：滚轮窗口一并结束，之后的增长重新跟上。
		clearWheelGesture();
		if (scrollSettleTimerRef.current !== null) {
			window.clearTimeout(scrollSettleTimerRef.current);
			scrollSettleTimerRef.current = null;
		}
		captureState();
	}, [captureState, clearWheelGesture]);
	const scheduleScrollSettle = useCallback(() => {
		if (scrollSettleTimerRef.current !== null) window.clearTimeout(scrollSettleTimerRef.current);
		scrollSettleTimerRef.current = window.setTimeout(settleScroll, SCROLL_SETTLE_DELAY_MS);
	}, [settleScroll]);
	const onScroll = useCallback(() => {
		const element = scrollerElementRef.current;
		if (element && pointerScrollingRef.current) {
			const scrollTop = element.scrollTop;
			if (scrollTop < lastScrollTopRef.current - 0.5) {
				lastUserScrollDirectionRef.current = "up";
				stopFollowingBottom();
			} else if (scrollTop > lastScrollTopRef.current + 0.5) {
				lastUserScrollDirectionRef.current = "down";
			}
			lastScrollTopRef.current = scrollTop;
		}
		scheduleScrollToBottomVisibilityUpdate();
		scheduleScrollSettle();
	}, [scheduleScrollSettle, scheduleScrollToBottomVisibilityUpdate, stopFollowingBottom]);

	const previousResetKeyRef = useRef<string | null | undefined>(resetKey);
	useEffect(() => {
		if (previousResetKeyRef.current === resetKey) return;
		previousResetKeyRef.current = resetKey;
		releaseRow();
		if (lerpAnimationFrameRef.current !== null) {
			cancelAnimationFrame(lerpAnimationFrameRef.current);
			lerpAnimationFrameRef.current = null;
		}
		climbRef.current = null;
		stageRef.current.clear();
		writtenScrollTopRef.current = null;
		sendGlideRef.current = false;
		sendAnchorRef.current = null;
		clearWheelGesture();
		browsingHistoryRef.current = !shouldInitiallyFollowBottom;
		lastUserScrollDirectionRef.current = null;
		setShouldFollowBottom(shouldInitiallyFollowBottom);
		skipNextLerpRef.current = true;
	}, [clearWheelGesture, releaseRow, resetKey, setShouldFollowBottom, shouldInitiallyFollowBottom]);

	useEffect(() => {
		if (!initialTargetKey || !getItemKey || items.length === 0) return;
		const index = items.findIndex((item) => getItemKey(item) === initialTargetKey);
		onInitialTargetHandled?.();
		if (index < 0) {
			browsingHistoryRef.current = false;
			lastUserScrollDirectionRef.current = null;
			setShouldFollowBottom(true);
			requestAnimationFrame(() => {
				virtuosoRef.current?.scrollToIndex?.({ index: "LAST", align: "end", behavior: "auto" });
			});
			return;
		}
		setShouldFollowBottom(false);
		skipNextLerpRef.current = true;
		requestAnimationFrame(() => {
			virtuosoRef.current?.scrollToIndex?.({ index, align: "center", behavior: "smooth" });
		});
	}, [getItemKey, initialTargetKey, items, onInitialTargetHandled, setShouldFollowBottom]);

	// 空列表挂载后历史才补齐、或切换会话时上一会话 items 仍在随后才被替换时，
	// initialTopMostItemIndex 早已错过生效时机（Virtuoso 只在挂载那一刻读取），
	// 这里在第一批当前会话消息到达后补一次尾部落地；命中缓存快照或指定了 initialTargetKey 时各有自己的定位语义。
	useEffect(() => {
		if (!pendingInitialTailRef.current || initialTargetKey || items.length === 0) return;
		pendingInitialTailRef.current = false;
		browsingHistoryRef.current = false;
		lastUserScrollDirectionRef.current = null;
		setShouldFollowBottom(true);
		requestAnimationFrame(() => {
			virtuosoRef.current?.scrollToIndex?.({ index: "LAST", align: "end", behavior: "auto" });
		});
	}, [initialTargetKey, items, setShouldFollowBottom]);

	useEffect(() => {
		void items;
		void active;
		if (skipNextLerpRef.current) {
			skipNextLerpRef.current = false;
			return;
		}
		if (shouldFollowBottomRef.current) startFollowingBottom();
	}, [active, items, startFollowingBottom]);

	const previousItemsRef = useRef({ count: items.length, lastKey });
	useLayoutEffect(() => {
		const previous = previousItemsRef.current;
		previousItemsRef.current = { count: items.length, lastKey };
		if (
			shouldFollowOnAppend !== undefined &&
			appendedItems(items, previous.count, previous.lastKey, getItemKey).some(shouldFollowOnAppend)
		) {
			browsingHistoryRef.current = false;
			lastUserScrollDirectionRef.current = null;
			setShouldFollowBottom(true);
		}
	}, [getItemKey, items, lastKey, setShouldFollowBottom, shouldFollowOnAppend]);

	const scrollerRef = useCallback((element: HTMLElement | Window | null) => {
		const next = element instanceof HTMLElement ? element : null;
		scrollerElementRef.current = next;
		lastScrollTopRef.current = next?.scrollTop ?? 0;
		setScrollerElement(next);
		if (next) {
			// 滚动到底/顶时不再把滚轮交给外层容器：否则外层（会话页、侧栏）跟着滚，
			// 而列表又被程序化贴底拉回来，鼠标滚起来就是「一下跟一下不跟」的拉扯感。
			next.style.overscrollBehavior = "contain";
			next.style.overflowAnchor = "none";
		}
	}, []);

	const snapToBottom = useCallback(() => {
		snapAnimationFrameRef.current = null;
		const element = scrollerElementRef.current;
		if (!element || !shouldFollowBottomRef.current || wheelGestureRef.current) return;
		const target = Math.max(0, element.scrollHeight - element.clientHeight);
		if (Math.abs(target - element.scrollTop) > 0.5) element.scrollTop = target;
	}, []);

	const isResizing = useCallback(() => {
		if (isWindowResizing()) return true;
		const resizing =
			typeof document === "undefined" ? null : document.documentElement.getAttribute(RESIZING_ATTRIBUTE);
		// 拖面板时消息流的宽度是锁住的，高度变化只来自新内容或停顿后的重排，照常跟随。
		if (resizing === RESIZING_PINNED) return false;
		return layoutResizingRef.current || resizing !== null;
	}, []);

	const scheduleSnapToBottom = useCallback(() => {
		if (isResizing() || !shouldFollowBottomRef.current || snapAnimationFrameRef.current !== null) {
			return;
		}
		snapAnimationFrameRef.current = requestAnimationFrame(snapToBottom);
	}, [isResizing, snapToBottom]);

	/** 内容高度刚变、还没绘制：立刻按新高度补偿正文之后的部分，否则标签会错位一帧再回来。 */
	const holdTail = useCallback(() => {
		const element = scrollerElementRef.current;
		if (!element || !glidingRef.current || !shouldFollowBottomRef.current || getStreamingMotion() !== "smooth")
			return;
		const { climb, extent } = syncClimb(element);
		const applied = element.scrollTop;
		stageRef.current.apply(element, extent - (applied > 0 ? applied + element.clientHeight : climb.position()));
	}, [syncClimb]);

	// 流式期间内容按行增长：直接跳到底会让整屏文字一格一格往上蹦，改为滑过去（超过一屏仍直接贴底，见 tickLerp）。
	const onTotalListHeightChange = useCallback(
		(_height: number) => {
			if (isResizing()) return;
			updateScrollToBottomVisibility();
			// 此刻 scrollHeight 可能还没更新：距离留到下一帧的滑动里再量。
			if (glidingRef.current && shouldFollowBottomRef.current) {
				holdTail();
				startFollowingBottom();
				return;
			}
			scheduleSnapToBottom();
		},
		[holdTail, isResizing, scheduleSnapToBottom, startFollowingBottom, updateScrollToBottomVisibility],
	);

	useEffect(() => {
		const wasResizing = previousLayoutResizingRef.current;
		previousLayoutResizingRef.current = layoutResizing;
		if (!wasResizing || layoutResizing) return;
		const animationFrame = requestAnimationFrame(() => {
			snapToBottom();
			updateScrollToBottomVisibility();
		});
		return () => cancelAnimationFrame(animationFrame);
	}, [layoutResizing, snapToBottom, updateScrollToBottomVisibility]);

	// 不等 Virtuoso 通报总高度，自己盯着列表：表格、代码块重排、之前的回复收起时，
	// 在同一帧绘制前就补上。列表元素会随数据重建，每次渲染后核对。
	const listObserverRef = useRef<{ readonly list: Element; readonly observer: ResizeObserver } | null>(null);
	useLayoutEffect(() => {
		const list = scrollerElement?.querySelector(MESSAGE_FEED_LIST_SELECTOR) ?? null;
		if (listObserverRef.current?.list === list) return;
		listObserverRef.current?.observer.disconnect();
		listObserverRef.current = null;
		if (!list) return;
		const observer = new ResizeObserver(() => {
			if (isResizing() || !glidingRef.current || !shouldFollowBottomRef.current) return;
			holdTail();
			startFollowingBottom();
		});
		observer.observe(list);
		listObserverRef.current = { list, observer };
	});
	useEffect(
		() => () => {
			listObserverRef.current?.observer.disconnect();
			listObserverRef.current = null;
		},
		[],
	);

	useEffect(() => (scrollerElement ? attachScrollbarPresence(scrollerElement) : undefined), [scrollerElement]);

	useEffect(() => {
		const element = scrollerElement;
		if (!element) return;
		element.addEventListener("wheel", onWheel, { passive: true });
		element.addEventListener("touchstart", onTouchStart, { passive: true });
		element.addEventListener("touchmove", onTouchMove, { passive: true });
		element.addEventListener("pointerdown", onPointerDown, { passive: true });
		element.addEventListener("pointerup", onPointerEnd, { passive: true });
		element.addEventListener("pointercancel", onPointerEnd, { passive: true });
		element.addEventListener("scroll", onScroll, { passive: true });
		element.addEventListener("scrollend", settleScroll, { passive: true });
		const resizeObserver = new ResizeObserver(() => {
			if (isResizing()) return;
			updateScrollToBottomVisibility();
			scheduleSnapToBottom();
		});
		resizeObserver.observe(element);
		let windowResizeEndFrame: number | null = null;
		const unsubscribeWindowResizeEnd = onWindowResizeEnd(() => {
			if (windowResizeEndFrame !== null) cancelAnimationFrame(windowResizeEndFrame);
			windowResizeEndFrame = requestAnimationFrame(() => {
				windowResizeEndFrame = null;
				updateScrollToBottomVisibility();
				snapToBottom();
			});
		});
		return () => {
			element.removeEventListener("wheel", onWheel);
			element.removeEventListener("touchstart", onTouchStart);
			element.removeEventListener("touchmove", onTouchMove);
			element.removeEventListener("pointerdown", onPointerDown);
			element.removeEventListener("pointerup", onPointerEnd);
			element.removeEventListener("pointercancel", onPointerEnd);
			element.removeEventListener("scroll", onScroll);
			element.removeEventListener("scrollend", settleScroll);
			resizeObserver.disconnect();
			unsubscribeWindowResizeEnd();
			if (windowResizeEndFrame !== null) {
				cancelAnimationFrame(windowResizeEndFrame);
				windowResizeEndFrame = null;
			}
			if (scrollSettleTimerRef.current !== null) {
				window.clearTimeout(scrollSettleTimerRef.current);
				scrollSettleTimerRef.current = null;
			}
			captureState();
			if (snapAnimationFrameRef.current !== null) {
				cancelAnimationFrame(snapAnimationFrameRef.current);
				snapAnimationFrameRef.current = null;
			}
		};
	}, [
		captureState,
		isResizing,
		onPointerDown,
		onPointerEnd,
		onScroll,
		onTouchMove,
		onTouchStart,
		onWheel,
		scheduleSnapToBottom,
		scrollerElement,
		settleScroll,
		snapToBottom,
		updateScrollToBottomVisibility,
	]);

	useEffect(
		() => () => {
			// 句柄必须一并清空：效果会被重放（StrictMode 挂载时就会），留着已取消的句柄，跟随循环就再也启动不了。
			for (const frameRef of [lerpAnimationFrameRef, snapAnimationFrameRef, visibilityAnimationFrameRef]) {
				if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
				frameRef.current = null;
			}
			stageRef.current.clear();
			clearWheelGesture();
			if (scrollSettleTimerRef.current !== null) window.clearTimeout(scrollSettleTimerRef.current);
			captureState();
		},
		[captureState, clearWheelGesture],
	);

	// Virtuoso 的 followOutput 只短暂观察内容增长。总高度事件覆盖延迟挂载、
	// Markdown 与工具结果的多轮重测；列表渲染窗口保持固定，不在滚动过程中改布局参数。
	// 流式期间交给上面的滑动跟随：Virtuoso 的 followOutput 会在增长时瞬间贴底，抵消滑动。
	return {
		toggleInPlace,
		followOutput: followOutputEnabled && !gliding ? "auto" : false,
		initialTopMostItemIndex,
		onAtBottomChange,
		onTotalListHeightChange,
		restoreStateFrom,
		scrollerElement,
		scrollerRef,
		scrollToBottom,
		scrollToItem,
		showScrollToBottom,
		virtuosoRef,
	};
}
