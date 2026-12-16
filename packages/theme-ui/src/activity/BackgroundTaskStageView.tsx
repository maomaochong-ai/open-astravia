import { useVirtualizer } from "@tanstack/react-virtual";
import { Button } from "@astravia-org/ui/button";
import { Dialog } from "radix-ui";
import { type JSX, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ScrollFade } from "../shared/ScrollFade";
import { StageDialogContent } from "../shared/StageDialogContent";
import {
	BackgroundTaskKindBadge,
	BackgroundTaskStatusIndicator,
	type BackgroundWorkViewItem,
	isBackgroundWorkActive,
} from "./BackgroundTasksTabPanelView";

export const BACKGROUND_OUTPUT_VIRTUALIZE_THRESHOLD = 120;
export const BACKGROUND_OUTPUT_MAX_SEGMENT_CHARS = 2000;
const ESTIMATED_LINE_HEIGHT_PX = 20;
const VIRTUAL_OVERSCAN = 24;
const VIRTUAL_INITIAL_RECT = { width: 640, height: 460 } as const;
const PIN_BOTTOM_TOLERANCE_PX = 48;

export interface BackgroundTaskStageViewLabels {
	readonly close: string;
	readonly command: string;
	readonly task: string;
	readonly output: string;
	readonly loadingOutput: string;
	readonly noOutput: string;
	readonly error: string;
	readonly status: string;
	readonly duration: string;
	readonly exitCode: string;
	readonly cwd: string;
	readonly processGroup: string;
	readonly progress: string;
	readonly usage: string;
	readonly server: string;
	readonly tool: string;
	readonly stop: string;
	readonly copyOutput: string;
	readonly copied: string;
	readonly jumpToBottom: string;
	readonly lineUnit: string;
	readonly characterUnit: string;
	readonly bashDescription: string;
	readonly detachedDescription: string;
	readonly mcpDescription: string;
}

export interface BackgroundTaskStageViewProps {
	readonly item: BackgroundWorkViewItem | null;
	/** Full execution output text for the selected item (loaded on demand for bash tasks). */
	readonly outputText: string;
	/** True while the initial full output read is still in flight. */
	readonly outputLoading?: boolean;
	readonly labels: BackgroundTaskStageViewLabels;
	readonly onClose: () => void;
	readonly onStop: (id: string, kind: "bash" | "subagent" | "mcp") => void;
}

/**
 * Splits log output into display lines while chunking ultra-long single lines (e.g. minified JSON)
 * so virtualized scrolling never lays out a megabyte-sized DOM text node.
 */
export function splitOutputIntoDisplayLines(
	text: string,
	maxSegmentChars: number = BACKGROUND_OUTPUT_MAX_SEGMENT_CHARS,
): readonly string[] {
	if (text.length === 0) return [];
	const normalized = text.includes("\r") ? text.replace(/\r\n?/g, "\n") : text;
	const rawLines = normalized.split("\n");
	if (rawLines.length > 1 && rawLines[rawLines.length - 1] === "") {
		rawLines.pop();
	}
	const result: string[] = [];
	for (const line of rawLines) {
		if (line.length <= maxSegmentChars) {
			result.push(line);
			continue;
		}
		for (let offset = 0; offset < line.length; offset += maxSegmentChars) {
			result.push(line.slice(offset, offset + maxSegmentChars));
		}
	}
	return result;
}

export function countOutputLines(text: string): number {
	if (text.length === 0) return 0;
	let count = 1;
	const end = text.endsWith("\n") ? text.length - 1 : text.length;
	for (let i = 0; i < end; i++) {
		if (text.charCodeAt(i) === 10) count++;
	}
	return count;
}

function Fact({ label, title, children }: { readonly label: string; readonly title?: string; readonly children: ReactNode }): JSX.Element {
	return (
		<div className="flex items-baseline justify-between gap-3">
			<dt className="shrink-0 text-muted-foreground">{label}</dt>
			<dd className="min-w-0 truncate font-medium tabular-nums text-foreground" title={title}>
				{children}
			</dd>
		</div>
	);
}

function VirtualizedLines({
	lines,
	scrollEl,
	followBottom,
	pinnedToBottomRef,
}: {
	readonly lines: readonly string[];
	readonly scrollEl: HTMLDivElement | null;
	readonly followBottom: boolean;
	readonly pinnedToBottomRef: { current: boolean };
}): JSX.Element {
	const virtualizer = useVirtualizer({
		count: lines.length,
		getScrollElement: () => scrollEl,
		estimateSize: () => ESTIMATED_LINE_HEIGHT_PX,
		measureElement: (element) => element.getBoundingClientRect().height || ESTIMATED_LINE_HEIGHT_PX,
		overscan: VIRTUAL_OVERSCAN,
		initialRect: VIRTUAL_INITIAL_RECT,
		useFlushSync: false,
	});

	useEffect(() => {
		if (!followBottom || !pinnedToBottomRef.current || lines.length === 0) return;
		virtualizer.scrollToIndex(lines.length - 1, { align: "end" });
	}, [followBottom, lines.length, pinnedToBottomRef, virtualizer]);

	return (
		<div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
			{virtualizer.getVirtualItems().map((virtualRow) => {
				const line = lines[virtualRow.index] ?? "";
				return (
					<div
						key={virtualRow.key}
						data-index={virtualRow.index}
						ref={virtualizer.measureElement}
						className="absolute left-0 top-0 w-full whitespace-pre-wrap break-words font-mono text-[12px] leading-[1.6] text-foreground/90"
						style={{ transform: `translateY(${virtualRow.start}px)` }}
					>
						{line.length > 0 ? line : "\u00A0"}
					</div>
				);
			})}
		</div>
	);
}

function OutputSection({
	text,
	loading,
	followBottom,
	labels,
}: {
	readonly text: string;
	readonly loading: boolean;
	readonly followBottom: boolean;
	readonly labels: BackgroundTaskStageViewLabels;
}): JSX.Element {
	const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
	const [showJumpToBottom, setShowJumpToBottom] = useState(false);
	const [copied, setCopied] = useState(false);
	const pinnedToBottomRef = useRef(followBottom);
	const copyTimerRef = useRef<number | undefined>(undefined);

	const displayLines = useMemo(() => splitOutputIntoDisplayLines(text), [text]);
	const rawLineCount = useMemo(() => countOutputLines(text), [text]);
	const virtualized = displayLines.length >= BACKGROUND_OUTPUT_VIRTUALIZE_THRESHOLD;

	useEffect(() => {
		return () => {
			if (copyTimerRef.current !== undefined) window.clearTimeout(copyTimerRef.current);
		};
	}, []);

	const updateScrollPosition = useCallback((el: HTMLDivElement | null) => {
		if (!el) return;
		const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
		const atBottom = distanceFromBottom <= PIN_BOTTOM_TOLERANCE_PX;
		pinnedToBottomRef.current = atBottom;
		const shouldShow = el.scrollHeight > el.clientHeight + PIN_BOTTOM_TOLERANCE_PX && !atBottom;
		setShowJumpToBottom((prev) => (prev === shouldShow ? prev : shouldShow));
	}, []);

	useEffect(() => {
		if (!scrollEl || virtualized) return;
		if (followBottom && pinnedToBottomRef.current) {
			scrollEl.scrollTop = scrollEl.scrollHeight;
		}
		updateScrollPosition(scrollEl);
	}, [followBottom, scrollEl, text, updateScrollPosition, virtualized]);

	const handleCopy = useCallback(() => {
		if (!text) return;
		void navigator.clipboard?.writeText(text);
		setCopied(true);
		if (copyTimerRef.current !== undefined) window.clearTimeout(copyTimerRef.current);
		copyTimerRef.current = window.setTimeout(() => {
			copyTimerRef.current = undefined;
			setCopied(false);
		}, 1500);
	}, [text]);

	const handleJumpToBottom = useCallback(() => {
		if (!scrollEl) return;
		pinnedToBottomRef.current = true;
		scrollEl.scrollTop = scrollEl.scrollHeight;
		setShowJumpToBottom(false);
	}, [scrollEl]);

	return (
		<section className="flex min-h-0 flex-1 flex-col gap-1.5">
			<div className="flex shrink-0 items-center justify-between gap-2 text-[11px] text-muted-foreground">
				<div className="flex min-w-0 items-center gap-2">
					<span className="font-medium">{labels.output}</span>
					{text.length > 0 ? (
						<span className="truncate tabular-nums text-muted-foreground/70">
							{rawLineCount.toLocaleString()} {labels.lineUnit} · {text.length.toLocaleString()} {labels.characterUnit}
						</span>
					) : null}
				</div>
				<div className="flex shrink-0 items-center gap-1">
					{showJumpToBottom ? (
						<Button
							type="button"
							variant="ghost"
							size="xs"
							onClick={handleJumpToBottom}
							className="h-6 rounded-md px-1.5 text-[11px] text-muted-foreground"
						>
							<span className="icon-[solar--alt-arrow-down-linear] h-3 w-3" />
							<span>{labels.jumpToBottom}</span>
						</Button>
					) : null}
					{text.length > 0 ? (
						<Button
							type="button"
							variant="ghost"
							size="xs"
							onClick={handleCopy}
							className="h-6 rounded-md px-1.5 text-[11px] text-muted-foreground"
						>
							<span className={copied ? "icon-[solar--check-circle-linear] h-3 w-3 text-emerald-400" : "icon-[solar--copy-linear] h-3 w-3"} />
							<span>{copied ? labels.copied : labels.copyOutput}</span>
						</Button>
					) : null}
				</div>
			</div>
			{loading && text.length === 0 ? (
				<div className="flex h-[200px] items-center justify-center rounded-md bg-muted/40 px-4 text-[12px] text-muted-foreground">
					{labels.loadingOutput}
				</div>
			) : text.length === 0 ? (
				<div className="rounded-md bg-muted/40 px-3.5 py-3 text-[12px] text-muted-foreground/75">
					{labels.noOutput}
				</div>
			) : (
				<ScrollFade
					edges="both"
					fadeSize={20}
					onScrollRef={setScrollEl}
					onScroll={(event) => updateScrollPosition(event.currentTarget)}
					data-output-virtualized={virtualized ? "true" : "false"}
					className={
						virtualized
							? "h-[min(58vh,480px)] min-h-[200px] flex-1 overflow-y-auto rounded-md bg-muted/40 px-3.5 py-2.5"
							: "max-h-[min(58vh,480px)] min-h-0 flex-1 overflow-y-auto rounded-md bg-muted/40 px-3.5 py-2.5"
					}
					style={{ contain: "layout style", overflowAnchor: "none" }}
				>
					{virtualized ? (
						<VirtualizedLines
							lines={displayLines}
							scrollEl={scrollEl}
							followBottom={followBottom}
							pinnedToBottomRef={pinnedToBottomRef}
						/>
					) : (
						<pre className="whitespace-pre-wrap break-words font-mono text-[12px] leading-[1.6] text-foreground/90">
							{text}
						</pre>
					)}
				</ScrollFade>
			)}
		</section>
	);
}

/**
 * Full-window stage dialog for inspecting one background task, modeled after `CodemodeRunStage`.
 * Displays full execution output with virtualized scrolling on the left and structured metadata on the right.
 */
export function BackgroundTaskStageView({
	item,
	outputText,
	outputLoading = false,
	labels,
	onClose,
	onStop,
}: BackgroundTaskStageViewProps): JSX.Element {
	const open = item !== null;
	const active = item !== null && isBackgroundWorkActive(item);

	return (
		<Dialog.Root
			open={open}
			onOpenChange={(nextOpen) => {
				if (!nextOpen) onClose();
			}}
		>
			{item ? (
				<StageDialogContent
					closeLabel={labels.close}
					onOpenAutoFocus={(event) => event.preventDefault()}
					artwork={
						<div className="flex max-h-[calc(100vh-112px)] w-[min(680px,calc(100vw-64px))] flex-col gap-5">
							{item.kind === "subagent" ? (
								<>
									<section className="grid min-w-0 shrink-0 gap-1.5">
										<div className="text-[11px] font-medium text-muted-foreground">{labels.task}</div>
										<div className="max-h-[140px] overflow-auto rounded-md bg-muted/40 px-3.5 py-2.5 text-[12px] leading-relaxed text-foreground whitespace-pre-wrap break-words">
											{item.taskPreview}
										</div>
									</section>
									{item.errorLabel || item.errorDetail ? (
										<section className="grid min-w-0 shrink-0 gap-1">
											<div className="text-[11px] font-medium text-destructive">{labels.error}</div>
											<div className="max-h-[120px] overflow-auto rounded-md border border-destructive/20 bg-destructive/10 px-3.5 py-2 text-[12px] leading-relaxed text-destructive">
												{item.errorLabel ? <div className="font-medium">{item.errorLabel}</div> : null}
												{item.errorDetail ? <div className="mt-0.5 whitespace-pre-wrap break-words">{item.errorDetail}</div> : null}
											</div>
										</section>
									) : null}
									<OutputSection
										text={outputText}
										loading={outputLoading}
										followBottom={active}
										labels={labels}
									/>
								</>
							) : item.kind === "mcp" ? (
								<OutputSection
									text={outputText}
									loading={outputLoading}
									followBottom={active}
									labels={labels}
								/>
							) : (
								<>
									<section className="grid min-w-0 shrink-0 gap-1.5">
										<div className="text-[11px] font-medium text-muted-foreground">{labels.command}</div>
										<div className="flex max-h-[120px] items-start gap-2 overflow-auto rounded-md bg-muted/40 px-3.5 py-2.5 font-mono text-[12px] leading-relaxed text-foreground">
											<span aria-hidden className="shrink-0 select-none text-muted-foreground/55">
												$
											</span>
											<span className="min-w-0 flex-1 whitespace-pre-wrap break-all">{item.command}</span>
										</div>
									</section>
									<OutputSection
										text={outputText}
										loading={outputLoading}
										followBottom={active}
										labels={labels}
									/>
								</>
							)}
						</div>
					}
				>
					<Dialog.Title className="flex flex-wrap items-center gap-2 text-[20px] font-semibold text-foreground">
						<span className="min-w-0 break-all">
							{item.kind === "subagent" ? item.taskName : item.kind === "mcp" ? item.toolName : item.id}
						</span>
						{item.kind === "subagent" ? (
							<BackgroundTaskKindBadge tone="primary">{item.agentType}</BackgroundTaskKindBadge>
						) : item.kind === "mcp" ? (
							<BackgroundTaskKindBadge tone="primary">MCP</BackgroundTaskKindBadge>
						) : (
							<BackgroundTaskKindBadge tone="neutral" title={item.badgeTitle}>
								{item.badgeLabel ?? "bash"}
							</BackgroundTaskKindBadge>
						)}
					</Dialog.Title>
					<Dialog.Description className="mt-2 break-words text-[13px] leading-relaxed text-muted-foreground">
						{item.kind === "subagent"
							? item.path
							: item.kind === "mcp"
								? `${item.serverName} · ${labels.mcpDescription}`
								: item.badgeLabel
									? labels.detachedDescription
									: labels.bashDescription}
					</Dialog.Description>
					<dl className="mt-6 flex flex-col gap-2.5 text-[12px]">
						<Fact label={labels.status}>
							<BackgroundTaskStatusIndicator
								status={item.status}
								label={item.statusLabel}
								className={item.statusClassName}
							/>
						</Fact>
						<Fact label={labels.duration}>{item.durationLabel}</Fact>
						{item.kind === "subagent" ? (
							<>
								{item.progressLabel ? <Fact label={labels.progress}>{item.progressLabel}</Fact> : null}
								{item.usageLabel ? <Fact label={labels.usage} title={item.usageLabel}>{item.usageLabel}</Fact> : null}
							</>
						) : item.kind === "mcp" ? (
							<>
								<Fact label={labels.server} title={item.serverName}>{item.serverName}</Fact>
								<Fact label={labels.tool} title={item.toolName}>{item.toolName}</Fact>
							</>
						) : (
							<>
								{item.exitCode !== undefined ? <Fact label={labels.exitCode}>{item.exitCode}</Fact> : null}
								{item.cwd ? (
									<Fact label={labels.cwd} title={item.cwd}>
										<span className="font-mono text-[11px]">{item.cwd}</span>
									</Fact>
								) : null}
								{item.processGroupId !== undefined ? (
									<Fact label={labels.processGroup}>{item.processGroupId}</Fact>
								) : null}
							</>
						)}
					</dl>
					{active ? (
						<div className="mt-6">
							<Button
								type="button"
								variant="outline"
								size="sm"
								onClick={() => onStop(item.id, item.kind ?? "bash")}
								className="w-full justify-center gap-1.5 text-destructive hover:bg-destructive/10 hover:text-destructive"
							>
								<span className="icon-[solar--stop-circle-linear] h-3.5 w-3.5" />
								<span>{labels.stop}</span>
							</Button>
						</div>
					) : null}
				</StageDialogContent>
			) : null}
		</Dialog.Root>
	);
}
