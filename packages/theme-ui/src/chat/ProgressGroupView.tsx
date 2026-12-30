import { GlassButton } from "@astravia-org/ui/glass-button";
import { Slot } from "radix-ui";
import {
	createContext,
	forwardRef,
	type ButtonHTMLAttributes,
	type ComponentPropsWithoutRef,
	type JSX,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from "react";
import "./message-feed-floating.css";
import "./progress-group-sticky.css";
import { CollapsePanel } from "../shared/CollapsePanel";
import { RollingText } from "../shared/RollingText";
import { getStreamingMotion } from "../shared/streaming-motion";
import { useStatusTransition } from "../shared/useStatusTransition";

const ROW_BUTTON =
	"inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-lg px-1.5 py-1 text-left transition-colors";

/** A row between two texts: starts where the text does and stays quiet until pointed at. */
export const PLAIN_ROW_BUTTON =
	"group/plain-row inline-flex max-w-full min-w-0 items-center gap-1 py-1 text-left";
export const PLAIN_ROW_TITLE =
	"text-[13px] text-muted-foreground/70 transition-colors group-hover/plain-row:text-foreground/80";

interface ProgressGroupContextValue {
	/** Closed from a stuck header: the steps go at once instead of shrinking under it. */
	readonly closesAtOnce: boolean;
	readonly done: boolean;
	readonly expanded: boolean;
	readonly exportMode: boolean;
	readonly hasRows: boolean;
	readonly open: boolean;
	readonly panelId?: string;
	readonly toggle: (trigger: HTMLElement) => void;
}

const ProgressGroupContext = createContext<ProgressGroupContextValue | null>(null);

export interface ProgressGroupRootProps {
	readonly blockCount: number;
	readonly children: ReactNode;
	readonly done: boolean;
	readonly expanded?: boolean;
	readonly exportMode?: boolean;
	/** `trigger` is the pressed row, for hosts that keep it in place while the height changes. */
	readonly onToggle?: (trigger: HTMLElement) => void;
}

export function ProgressGroupRoot({
	blockCount,
	children,
	done,
	exportMode = false,
	expanded: expandedProp,
	onToggle,
}: ProgressGroupRootProps): JSX.Element {
	const [uncontrolled, setUncontrolled] = useState(false);
	const expanded = expandedProp ?? uncontrolled;
	const [closesAtOnce, setClosesAtOnce] = useState(false);
	const toggle = useCallback(
		(trigger: HTMLElement) => {
			setClosesAtOnce(expanded && isStuck(trigger));
			if (onToggle) onToggle(trigger);
			else setUncontrolled((value) => !value);
		},
		[expanded, onToggle],
	);
	const generatedId = useId();
	const panelId = exportMode ? `export-progress-group-${generatedId}` : undefined;
	const open = expanded || exportMode;
	const hasRows = blockCount > 0;
	const value = useMemo(
		() => ({ closesAtOnce, done, expanded, exportMode, hasRows, open, panelId, toggle }),
		[closesAtOnce, done, expanded, exportMode, hasRows, open, panelId, toggle],
	);
	return <ProgressGroupContext.Provider value={value}>{children}</ProgressGroupContext.Provider>;
}

function useProgressGroupContext(part: string): ProgressGroupContextValue {
	const context = useContext(ProgressGroupContext);
	if (!context) throw new Error(`${part} must be used within ProgressGroup.Root`);
	return context;
}

export interface ProgressGroupPrimitiveProps extends ComponentPropsWithoutRef<"div"> {
	readonly asChild?: boolean;
}

export const ProgressGroupFrame = forwardRef<HTMLDivElement, ProgressGroupPrimitiveProps>(
	function ProgressGroupFrame({ asChild = false, className, ...props }, forwardedRef) {
		const Comp = asChild ? Slot.Root : "div";
		return (
			<Comp
				ref={forwardedRef}
				className={`min-w-0 w-full${className ? ` ${className}` : ""}`}
				{...props}
			/>
		);
	},
);

const STICKY_HEADER_SELECTOR = "[data-progress-group-sticky]";

/** The header has left its own place at the top of the group to stay in view. */
function isStuck(trigger: HTMLElement): boolean {
	const header = trigger.closest<HTMLElement>(STICKY_HEADER_SELECTOR);
	const frame = header?.parentElement;
	return !!header && !!frame && header.getBoundingClientRect().top - frame.getBoundingClientRect().top > 1;
}

/**
 * Keeps the trigger in view while the reader is anywhere inside an open group, so it can be
 * closed without scrolling back. Pure CSS: nothing runs while scrolling.
 */
export function ProgressGroupStickyHeader({ children }: { readonly children: ReactNode }): JSX.Element {
	const { exportMode, hasRows, open } = useProgressGroupContext("ProgressGroup.StickyHeader");
	const sticky = open && hasRows && !exportMode;
	return (
		<div data-progress-group-sticky={sticky ? "on" : "off"}>
			{children}
			{/* 只借玻璃按钮的外观垫在标题后面，吸住时才显示；点击和焦点都归标题本身。 */}
			{sticky ? (
				<GlassButton
					aria-hidden
					blur={false}
					tabIndex={-1}
					data-message-feed-floating=""
					data-progress-group-surface=""
				/>
			) : null}
		</div>
	);
}

export interface ProgressGroupTriggerProps extends ButtonHTMLAttributes<HTMLButtonElement> {
	readonly asChild?: boolean;
}

export const ProgressGroupTrigger = forwardRef<HTMLButtonElement, ProgressGroupTriggerProps>(
	function ProgressGroupTrigger(
		{ asChild = false, className, onClick, type, ...props },
		forwardedRef,
	) {
		const { hasRows, open, panelId, toggle } = useProgressGroupContext("ProgressGroup.Trigger");
		const Comp = asChild ? Slot.Root : "button";
		return (
			<Comp
				ref={forwardedRef}
				type={asChild ? undefined : (type ?? "button")}
				onClick={(event) => {
					onClick?.(event);
					if (!event.defaultPrevented && hasRows) toggle(event.currentTarget);
				}}
				data-export-toggle={panelId}
				aria-expanded={open}
				disabled={!hasRows}
				className={`${PLAIN_ROW_BUTTON}${className ? ` ${className}` : ""}`}
				{...props}
			/>
		);
	},
);

export function ProgressGroupStatus(): JSX.Element {
	const { done } = useProgressGroupContext("ProgressGroup.Status");
	const ref = useStatusTransition(!done);
	return (
		<span
			ref={ref}
			className={
				done
					? "icon-[solar--check-circle-linear] h-3.5 w-3.5 shrink-0 text-emerald-400"
					: "icon-[solar--refresh-linear] h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground/60"
			}
		/>
	);
}

interface ProgressGroupTextPrimitiveProps extends ComponentPropsWithoutRef<"span"> {
	readonly asChild?: boolean;
}

export const ProgressGroupTitle = forwardRef<HTMLSpanElement, ProgressGroupTextPrimitiveProps>(
	function ProgressGroupTitle({ asChild = false, children, className, ...props }, forwardedRef) {
		const { done } = useProgressGroupContext("ProgressGroup.Title");
		const Comp = asChild ? Slot.Root : "span";
		return (
			<Comp
				ref={forwardedRef}
				data-progress-group-title={done ? "done" : "live"}
				className={`min-w-0 truncate ${done ? PLAIN_ROW_TITLE : "text-[13px] tool-call-shimmer-text"}${className ? ` ${className}` : ""}`}
				{...props}
			>
				{!asChild && typeof children === "string" ? <RollingText text={children} /> : children}
			</Comp>
		);
	},
);

export function ProgressGroupChevron(): JSX.Element | null {
	const { hasRows, open } = useProgressGroupContext("ProgressGroup.Chevron");
	if (!hasRows) return null;
		return (
			<span
				data-progress-group-chevron=""
				className={`icon-[solar--alt-arrow-right-linear] h-3.5 w-3.5 shrink-0 text-muted-foreground/40 transition-transform duration-200 ${open ? "rotate-90" : ""}`}
		/>
	);
}

/** 面板打开并挂好之后才出现的行要播入场；随面板一起挂载的行由面板自己展开，不重复播。 */
const RowEntranceContext = createContext<{ readonly current: boolean } | null>(null);

function RowEntranceScope({ children }: { readonly children: ReactNode }): JSX.Element {
	const readyRef = useRef(false);
	useEffect(() => {
		readyRef.current = true;
	}, []);
	return <RowEntranceContext.Provider value={readyRef}>{children}</RowEntranceContext.Provider>;
}

export function ProgressGroupContent({ children }: { readonly children: ReactNode }): JSX.Element {
	const { closesAtOnce, expanded, exportMode, hasRows, open, panelId } =
		useProgressGroupContext("ProgressGroup.Content");
	return (
		<CollapsePanel
			open={open && hasRows}
			instantClose={closesAtOnce}
			id={panelId}
			exportPanel={exportMode}
			hidden={exportMode && !expanded}
		>
			<RowEntranceScope>
				<div className="ml-1 flex flex-col gap-0.5 border-border/50 border-l pb-1 pl-2">{children}</div>
			</RowEntranceScope>
		</CollapsePanel>
	);
}

interface ProgressGroupRowContextValue {
	readonly exportMode: boolean;
	readonly open: boolean;
	readonly toggle: (trigger: HTMLElement) => void;
}

const ProgressGroupRowContext = createContext<ProgressGroupRowContextValue | null>(null);

export interface ProgressGroupRowRootProps {
	readonly children: ReactNode;
	readonly exportMode?: boolean;
	readonly expanded?: boolean;
	readonly onToggle?: (trigger: HTMLElement) => void;
}

export function ProgressGroupRowRoot({
	children,
	exportMode = false,
	expanded,
	onToggle,
}: ProgressGroupRowRootProps): JSX.Element {
	const [uncontrolled, setUncontrolled] = useState(false);
	const open = expanded ?? uncontrolled;
	const toggle = onToggle ?? ((): void => setUncontrolled(!uncontrolled));
	const value = useMemo(() => ({ exportMode, open, toggle }), [exportMode, open, toggle]);
	return <ProgressGroupRowContext.Provider value={value}>{children}</ProgressGroupRowContext.Provider>;
}

function useProgressGroupRowContext(part: string): ProgressGroupRowContextValue {
	const context = useContext(ProgressGroupRowContext);
	if (!context) throw new Error(`${part} must be used within ProgressGroup.RowRoot`);
	return context;
}

export interface ProgressGroupRowPrimitiveProps extends ComponentPropsWithoutRef<"div"> {
	readonly asChild?: boolean;
}

export const ProgressGroupRowFrame = forwardRef<
	HTMLDivElement,
	ProgressGroupRowPrimitiveProps
>(function ProgressGroupRowFrame({ asChild = false, className, ...props }, forwardedRef) {
	const Comp = asChild ? Slot.Root : "div";
	const entrance = useContext(RowEntranceContext);
	const [enters] = useState(() => entrance?.current === true && getStreamingMotion() === "smooth");
	return (
		<Comp
			ref={forwardedRef}
			className={`flex min-w-0 w-full flex-col gap-0.5${enters ? " streaming-enter" : ""}${className ? ` ${className}` : ""}`}
			{...props}
		/>
	);
});

export interface ProgressGroupRowTriggerProps extends ButtonHTMLAttributes<HTMLButtonElement> {
	readonly asChild?: boolean;
}

export const ProgressGroupRowTrigger = forwardRef<
	HTMLButtonElement,
	ProgressGroupRowTriggerProps
>(function ProgressGroupRowTrigger(
	{ asChild = false, className, disabled, onClick, type, ...props },
	forwardedRef,
) {
	const { exportMode, open, toggle } = useProgressGroupRowContext("ProgressGroup.RowTrigger");
	const Comp = asChild ? Slot.Root : "button";
	return (
		<Comp
			ref={forwardedRef}
			type={asChild ? undefined : (type ?? "button")}
			onClick={(event) => {
				onClick?.(event);
				if (!event.defaultPrevented && !disabled) toggle(event.currentTarget);
			}}
			aria-expanded={open || exportMode}
			disabled={disabled}
			className={`${ROW_BUTTON} enabled:hover:bg-muted/50${className ? ` ${className}` : ""}`}
			{...props}
		/>
	);
});

export function ProgressGroupRowStatus({
	status,
}: {
	readonly status: "pending" | "success" | "error" | "cancelled";
}): JSX.Element {
	const ref = useStatusTransition(status === "pending");
	return (
		<span
			ref={ref}
			className={
				status === "pending"
					? "icon-[solar--refresh-linear] h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground/50"
					: status === "error"
						? "icon-[solar--danger-circle-linear] h-3.5 w-3.5 shrink-0 text-destructive/70"
						: status === "cancelled"
							? "icon-[solar--close-circle-linear] h-3.5 w-3.5 shrink-0 text-muted-foreground/60"
							: "icon-[solar--check-read-linear] h-3.5 w-3.5 shrink-0 text-emerald-400"
			}
		/>
	);
}

export const ProgressGroupRowText = forwardRef<
	HTMLSpanElement,
	ProgressGroupTextPrimitiveProps
>(function ProgressGroupRowText({ asChild = false, className, ...props }, forwardedRef) {
	const Comp = asChild ? Slot.Root : "span";
	return (
		<Comp
			ref={forwardedRef}
			className={`min-w-0 truncate text-[12px] text-muted-foreground/80${className ? ` ${className}` : ""}`}
			{...props}
		/>
	);
});

export function ProgressGroupRowChevron(): JSX.Element {
	const { exportMode, open } = useProgressGroupRowContext("ProgressGroup.RowChevron");
	return (
		<span
			className={`icon-[solar--alt-arrow-right-linear] h-3.5 w-3.5 shrink-0 text-muted-foreground/40 transition-transform duration-200 ${open || exportMode ? "rotate-90" : ""}`}
		/>
	);
}

export function ProgressGroupRowContent({ children }: { readonly children: ReactNode }): JSX.Element {
	const { exportMode, open } = useProgressGroupRowContext("ProgressGroup.RowContent");

	return (
		<CollapsePanel open={open || exportMode}>
			<div className="min-w-0 pb-1 pl-6">{children}</div>
		</CollapsePanel>
	);
}

export const ProgressGroup = {
	Root: ProgressGroupRoot,
	Frame: ProgressGroupFrame,
	StickyHeader: ProgressGroupStickyHeader,
	Trigger: ProgressGroupTrigger,
	Status: ProgressGroupStatus,
	Title: ProgressGroupTitle,
	Chevron: ProgressGroupChevron,
	Content: ProgressGroupContent,
	RowRoot: ProgressGroupRowRoot,
	RowFrame: ProgressGroupRowFrame,
	RowTrigger: ProgressGroupRowTrigger,
	RowStatus: ProgressGroupRowStatus,
	RowText: ProgressGroupRowText,
	RowChevron: ProgressGroupRowChevron,
	RowContent: ProgressGroupRowContent,
} as const;
