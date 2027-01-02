import { cn } from "@astravia-org/ui/utils";
import { Slot } from "radix-ui";
import type { ComponentPropsWithoutRef, JSX, ReactNode, Ref } from "react";
import { forwardRef } from "react";
import { createPortal } from "react-dom";
import {
	type FollowOutput,
	type IndexLocationWithAlign,
	type ListItem,
	type ListRange,
	type SizeFunction,
	type StateSnapshot,
	Virtuoso,
	type VirtuosoHandle,
} from "react-virtuoso";
import { MessageFeedProvider, useMessageFeedContext } from "./MessageFeedContext";
import { MessageFeedLayoutList, MessageFeedLayoutTopInset } from "./MessageFeedLayoutView";

export interface MessageFeedRootProps {
	readonly children: ReactNode;
}

/** State boundary only. The caller composes the concrete host from MessageFeedLayout. */
export function MessageFeedRoot({ children }: MessageFeedRootProps): JSX.Element {
	return <MessageFeedProvider>{children}</MessageFeedProvider>;
}

export interface MessageFeedPrimitiveProps extends ComponentPropsWithoutRef<"div"> {
	readonly asChild?: boolean;
}

export const MessageFeedFooter = forwardRef<HTMLDivElement, MessageFeedPrimitiveProps>(function MessageFeedFooter(
	{ asChild = false, children, className, ...props },
	forwardedRef,
) {
	const { footerHost } = useMessageFeedContext("MessageFeed.Footer");
	if (!footerHost) return null;
	const Comp = asChild ? Slot.Root : "div";
	return createPortal(
		<Comp ref={forwardedRef} className={cn(className)} data-message-feed-part="footer" {...props}>
			{children}
		</Comp>,
		footerHost,
	);
});

export interface MessageFeedVirtualListProps<T> extends Omit<ComponentPropsWithoutRef<"div">, "children"> {
	readonly items: readonly T[];
	/** Renders one item; `index` is its position in `items`. */
	readonly children: (item: T, index: number) => ReactNode;
	readonly getKey?: (item: T, index: number) => string | number;
	readonly virtuosoRef?: Ref<VirtuosoHandle>;
	readonly scrollerRef?: (ref: HTMLElement | Window | null) => void;
	readonly atBottomStateChange?: (atBottom: boolean) => void;
	readonly totalListHeightChanged?: (height: number) => void;
	readonly itemsRendered?: (items: ListItem<T>[]) => void;
	readonly rangeChanged?: (range: ListRange) => void;
	readonly restoreStateFrom?: StateSnapshot;
	readonly followOutput?: FollowOutput;
	readonly initialTopMostItemIndex?: IndexLocationWithAlign | number;
	readonly overscan?: number | { main: number; reverse: number };
	readonly minOverscanItemCount?: number | { readonly top: number; readonly bottom: number };
	readonly increaseViewportBy?: number | { readonly top: number; readonly bottom: number };
	readonly defaultItemHeight?: number;
	readonly heightEstimates?: number[];
	readonly itemSize?: SizeFunction;
	readonly atBottomThreshold?: number;
	/** Virtuoso's index base; decrease by the number of prepended items. */
	readonly firstItemIndex?: number;
	/** Called when the user scrolls to the start of the list (load older history). */
	readonly startReached?: (index: number) => void;
}

/** Generic virtualized feed mechanics; item semantics and layout stay in caller composition. */
export function MessageFeedVirtualList<T>({
	items,
	children,
	getKey,
	virtuosoRef,
	scrollerRef,
	atBottomStateChange,
	totalListHeightChanged,
	itemsRendered,
	rangeChanged,
	restoreStateFrom,
	followOutput,
	initialTopMostItemIndex,
	overscan,
	increaseViewportBy,
	minOverscanItemCount,
	defaultItemHeight,
	heightEstimates,
	itemSize,
	atBottomThreshold,
	firstItemIndex,
	startReached,
	className,
	style,
	...hostProps
}: MessageFeedVirtualListProps<T>): JSX.Element {
	useMessageFeedContext("MessageFeed.VirtualList");
	// Virtuoso only accepts the first source that seeds an empty size tree. Forwarding both
	// makes the uniform default win before per-item estimates can describe tall message rows.
	const initialSizeProps =
		heightEstimates !== undefined && heightEstimates.length > 0
			? { heightEstimates }
			: defaultItemHeight !== undefined
				? { defaultItemHeight }
				: {};
	return (
		<Virtuoso
			{...hostProps}
			ref={virtuosoRef}
			data={items}
			skipAnimationFrameInResizeObserver
			itemContent={(index, item) => children(item, index)}
			{...(getKey ? { computeItemKey: (index: number, item: T) => getKey(item, index) } : {})}
			{...(scrollerRef ? { scrollerRef } : {})}
			{...(atBottomStateChange ? { atBottomStateChange } : {})}
			{...(totalListHeightChanged ? { totalListHeightChanged } : {})}
			{...(itemsRendered ? { itemsRendered } : {})}
			{...(rangeChanged ? { rangeChanged } : {})}
			{...(restoreStateFrom ? { restoreStateFrom } : {})}
			{...(followOutput !== undefined ? { followOutput } : {})}
			{...(initialTopMostItemIndex !== undefined ? { initialTopMostItemIndex } : {})}
			{...(overscan !== undefined ? { overscan } : {})}
			{...(minOverscanItemCount !== undefined ? { minOverscanItemCount } : {})}
			{...(increaseViewportBy !== undefined ? { increaseViewportBy } : {})}
			{...initialSizeProps}
			{...(itemSize !== undefined ? { itemSize } : {})}
			{...(atBottomThreshold !== undefined ? { atBottomThreshold } : {})}
			{...(firstItemIndex !== undefined ? { firstItemIndex } : {})}
			{...(startReached !== undefined ? { startReached } : {})}
			components={VIRTUAL_COMPONENTS}
			className={cn(className)}
			style={style}
		/>
	);
}

function MessageFeedVirtualFooterSlot(): JSX.Element {
	const { setFooterHost } = useMessageFeedContext("MessageFeed.VirtualFooter");
	return <div ref={setFooterHost} />;
}

const VIRTUAL_COMPONENTS = {
	List: MessageFeedLayoutList,
	// 沉浸式顶栏下由它给列表流顶部留白，见 MessageFeedLayoutTopInset。
	Header: MessageFeedLayoutTopInset,
	Footer: MessageFeedVirtualFooterSlot,
};

export const MessageFeed = {
	Root: MessageFeedRoot,
	VirtualList: MessageFeedVirtualList,
	Footer: MessageFeedFooter,
} as const;
