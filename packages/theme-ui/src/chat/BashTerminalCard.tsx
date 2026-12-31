import { Slot } from "radix-ui";
import { AnsiText } from "./ansi";
import {
	createContext,
	forwardRef,
	type ComponentPropsWithoutRef,
	type ReactNode,
	useContext,
	useEffect,
	useRef,
} from "react";
import { TOOL_PANEL_DIVIDER, TOOL_PANEL_FRAME, TOOL_PANEL_HEADER, ToolPanelIcon } from "./ToolPanel";

export type BashTerminalStatus = "pending" | "success" | "error" | "cancelled";

export interface BashTerminalLabels {
	readonly metaDescription: string;
}

interface BashTerminalContextValue {
	readonly command: string;
	readonly result?: string;
	readonly status: BashTerminalStatus;
	readonly isError?: boolean;
	readonly startedAt?: number;
	readonly startedAtLabel?: string;
	readonly durationLabel?: string;
	readonly phasesLabel?: string;
	readonly headerLabel: string;
	readonly labels: BashTerminalLabels;
}

const BashTerminalContext = createContext<BashTerminalContextValue | null>(null);

export interface BashTerminalRootProps extends BashTerminalContextValue {
	readonly children: ReactNode;
}

export function BashTerminalRoot({ children, ...value }: BashTerminalRootProps): JSX.Element {
	return <BashTerminalContext.Provider value={value}>{children}</BashTerminalContext.Provider>;
}

function useBashTerminalContext(part: string): BashTerminalContextValue {
	const context = useContext(BashTerminalContext);
	if (!context) throw new Error(`${part} must be used within BashTerminal.Root`);
	return context;
}

export interface BashTerminalPrimitiveProps extends ComponentPropsWithoutRef<"div"> {
	readonly asChild?: boolean;
}

function createPrimitive(displayName: string, baseClassName: string) {
	const Primitive = forwardRef<HTMLDivElement, BashTerminalPrimitiveProps>(function Primitive(
		{ asChild = false, className, ...props },
		forwardedRef,
	) {
		const Comp = asChild ? Slot.Root : "div";
		return (
			<Comp
				ref={forwardedRef}
				className={`${baseClassName}${className ? ` ${className}` : ""}`}
				{...props}
			/>
		);
	});
	Primitive.displayName = displayName;
	return Primitive;
}

export const BashTerminalCard = createPrimitive(
	"BashTerminal.Card",
	TOOL_PANEL_FRAME,
);
export const BashTerminalHeader = createPrimitive(
	"BashTerminal.Header",
	TOOL_PANEL_HEADER,
);
export const BashTerminalCopyAction = createPrimitive(
	"BashTerminal.CopyAction",
	"flex shrink-0 items-center",
);

export function BashTerminalStatusIcon(): JSX.Element {
	const { isError, status } = useBashTerminalContext("BashTerminal.StatusIcon");
	return <ToolPanelIcon icon="icon-[mdi--console-line]" failed={status === "error" || isError === true} />;
}

export function BashTerminalHeaderLabel(): JSX.Element {
	const { headerLabel, status } = useBashTerminalContext("BashTerminal.HeaderLabel");
	return (
		<span
			className={`min-w-0 flex-1 truncate text-[12px] text-muted-foreground ${
				status === "pending" ? "tool-call-shimmer-text" : ""
			}`}
		>
			{headerLabel}
		</span>
	);
}

export function BashTerminalCommand(): JSX.Element {
	const { command, status } = useBashTerminalContext("BashTerminal.Command");
	const pending = status === "pending";
	return (
		<div className="max-h-[180px] overflow-auto px-4 py-3.5 font-mono text-[12.5px] leading-[1.6]">
			<pre className="m-0 min-w-0 whitespace-pre-wrap break-words text-foreground">
				{command}
				{pending ? (
					<span
						className="ml-0.5 inline-block h-[1em] w-[0.5em] translate-y-[2px] bg-foreground/70 align-baseline"
						style={{ animation: "bash-cursor-blink 1s steps(1) infinite" }}
					/>
				) : null}
			</pre>
		</div>
	);
}

export function BashTerminalResult(): JSX.Element | null {
	const { result, status } = useBashTerminalContext("BashTerminal.Result");
	if (status === "pending" || !result) return null;
	return (
		<div className={`max-h-[300px] overflow-auto ${TOOL_PANEL_DIVIDER} px-4 py-3 font-mono text-[12px] leading-[1.6]`}>
			<pre className="m-0 min-w-0 whitespace-pre-wrap break-words text-muted-foreground">
				<AnsiText text={result} />
			</pre>
		</div>
	);
}

/** 头部只显示用时；开始时间与各阶段用时放在悬停提示里。 */
export function BashTerminalMeta(): JSX.Element | null {
	const {
		durationLabel,
		labels,
		phasesLabel,
		startedAt,
		startedAtLabel,
		status,
	} = useBashTerminalContext("BashTerminal.Meta");
	if (status === "pending" || startedAt === undefined) return null;
	const details = [startedAtLabel, durationLabel, phasesLabel].filter(Boolean).join(" · ");
	return (
		<span
			className="shrink-0 text-[11px] tabular-nums text-muted-foreground/60"
			title={`${details}\n${labels.metaDescription}`}
		>
			{durationLabel ?? startedAtLabel}
		</span>
	);
}

export function BashTerminalBackgroundTaskTail({
	children,
	taskId,
	status,
	tail,
}: {
	readonly children: ReactNode;
	readonly taskId: string;
	readonly status: string;
	readonly tail?: string;
}): JSX.Element {
	const tailRef = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const element = tailRef.current;
		if (element) element.scrollTop = element.scrollHeight;
	}, [tail, taskId, status]);
	return (
		<>
			{tail ? (
				<div
					ref={tailRef}
					className={`max-h-[180px] overflow-auto ${TOOL_PANEL_DIVIDER} px-4 py-3 font-mono text-[12px] leading-[1.6]`}
				>
					<pre className="m-0 min-w-0 whitespace-pre-wrap break-words text-muted-foreground">
						<AnsiText text={tail} />
					</pre>
				</div>
			) : null}
			<div className={`flex items-center gap-1.5 ${TOOL_PANEL_DIVIDER} px-4 py-2 text-[11px] text-muted-foreground/70`}>
				{children}
			</div>
		</>
	);
}

export const BashTerminal = {
	Root: BashTerminalRoot,
	Card: BashTerminalCard,
	Header: BashTerminalHeader,
	StatusIcon: BashTerminalStatusIcon,
	HeaderLabel: BashTerminalHeaderLabel,
	CopyAction: BashTerminalCopyAction,
	Command: BashTerminalCommand,
	Result: BashTerminalResult,
	Meta: BashTerminalMeta,
	BackgroundTaskTail: BashTerminalBackgroundTaskTail,
} as const;
