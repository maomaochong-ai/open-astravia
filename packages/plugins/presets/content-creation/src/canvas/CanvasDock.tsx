import { useTranslation } from "@astravia-org/plugin-sdk";
import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useRef, useState } from "react";
import type { CanvasTool } from "./canvas-tools";
import type { DirectorBranches } from "./director-branches";

type ViewMode = "canvas" | "storyboard";
type PopoverKind = "view" | "zoom" | "input" | "run" | null;
export type CanvasInputMode = "auto" | "trackpad" | "mouse";

const ZOOM_PRESETS = [50, 75, 100, 125, 150] as const;
const ZOOM_MIN = 25;
const ZOOM_MAX = 200;

interface CanvasDockProps {
	activeTool: CanvasTool;
	onAutoLayout?: () => void;
	onToolChange: (tool: CanvasTool) => void;
	zoomPercent?: number;
	onSetZoom?: (percent: number) => void;
	onFitView?: () => void;
	viewMode?: ViewMode;
	onViewModeChange?: (mode: ViewMode) => void;
	onOpenInteractive?: () => void;
	minimapVisible?: boolean;
	onToggleMinimap?: () => void;
	nodeCount?: number;
	runCount?: number;
	onRunAll?: () => void;
	onRunNodeIds?: (nodeIds: readonly string[]) => void;
	directorBranches?: DirectorBranches;
	runDisabledReason?: string;
	inputMode?: CanvasInputMode;
	onInputModeChange?: (mode: CanvasInputMode) => void;
}

export function CanvasDock({
	activeTool,
	onAutoLayout,
	onToolChange,
	zoomPercent = 100,
	onSetZoom,
	onFitView,
	viewMode = "canvas",
	onViewModeChange,
	onOpenInteractive,
	minimapVisible = true,
	onToggleMinimap,
	nodeCount = 0,
	runCount = 0,
	onRunAll,
	onRunNodeIds,
	directorBranches,
	runDisabledReason,
	inputMode = "auto",
	onInputModeChange,
}: CanvasDockProps) {
	const { t } = useTranslation();
	const rootRef = useRef<HTMLDivElement>(null);
	const popoverRef = useRef<HTMLDivElement>(null);
	const triggerRefs = useRef<Partial<Record<Exclude<PopoverKind, null>, HTMLButtonElement | null>>>({});
	const [openPopover, setOpenPopover] = useState<PopoverKind>(null);

	useEffect(() => {
		if (!openPopover) return;
		const close = (event: PointerEvent) => {
			if (event.target instanceof globalThis.Node && rootRef.current?.contains(event.target)) return;
			setOpenPopover(null);
		};
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			const previous = openPopover;
			setOpenPopover(null);
			triggerRefs.current[previous]?.focus();
		};
		document.addEventListener("pointerdown", close, true);
		window.addEventListener("keydown", onKeyDown);
		return () => {
			document.removeEventListener("pointerdown", close, true);
			window.removeEventListener("keydown", onKeyDown);
		};
	}, [openPopover]);

	useEffect(() => {
		if (!openPopover) return;
		const focusables = popoverRef.current?.querySelectorAll<HTMLElement>(
			'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
		);
		focusables?.[0]?.focus();
	}, [openPopover]);

	const togglePopover = (kind: Exclude<PopoverKind, null>) => {
		setOpenPopover((current) => (current === kind ? null : kind));
	};
	const onPopoverKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
		if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
		const items = Array.from(
			event.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])'),
		);
		if (items.length === 0) return;
		const current = items.indexOf(document.activeElement as HTMLElement);
		let next = current;
		if (event.key === "ArrowDown") next = current < 0 ? 0 : (current + 1) % items.length;
		else if (event.key === "ArrowUp") next = current <= 0 ? items.length - 1 : current - 1;
		else if (event.key === "Home") next = 0;
		else if (event.key === "End") next = items.length - 1;
		event.preventDefault();
		items[next]?.focus();
	};
	const closePopover = () => setOpenPopover(null);
	const clampedZoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(zoomPercent)));
	const isRunning = runCount > 0;
	const currentIds = directorBranches ? [...directorBranches.current] : undefined;
	const hasOtherBranches = Boolean(directorBranches?.other.size);
	const effectiveDisabledReason =
		currentIds?.length === 0 ? t("canvas.run.noShots") : runDisabledReason;
	const allDisabledReason = hasOtherBranches && openPopover === "run" ? runDisabledReason : undefined;
	const runLabel = currentIds
		? t("canvas.run.current", { count: currentIds.length })
		: t("canvas.runAll");
	const showRun = nodeCount > 0 && Boolean(onRunAll || (currentIds && onRunNodeIds));
	const triggerRun = () => {
		if (currentIds && onRunNodeIds) {
			if (currentIds.length > 0) onRunNodeIds(currentIds);
			return;
		}
		onRunAll?.();
	};
	const viewLabelKey =
		viewMode === "storyboard" ? "canvas.view.storyboard" : "canvas.view.canvas";
	const viewIconClass =
		viewMode === "storyboard" ? "icon-[lucide--clapperboard]" : "icon-[lucide--workflow]";

	return (
		<div
			ref={rootRef}
			className="otv-canvas-bottom-bar nowheel pointer-events-auto"
			data-testid="canvas-dock"
			style={openPopover ? { zIndex: 85 } : undefined}
		>
			{showRun && effectiveDisabledReason && !isRunning && !openPopover ? (
				<div id="canvas-run-reason" role="status" className="otv-icon-tooltip otv-bar-run-reason">
					{effectiveDisabledReason}
				</div>
			) : null}
			<div className="otv-canvas-bottom-bar-track">
				<button
					type="button"
					className={`otv-bar-btn otv-editor-toggle${activeTool === "select" ? " active" : ""}`}
					title={t("canvas.tool.select")}
					aria-label={t("canvas.tool.select")}
					aria-pressed={activeTool === "select"}
					data-testid="canvas-dock-tool-select"
					onClick={() => {
						onToolChange("select");
						closePopover();
					}}
				>
					<span className="icon-[lucide--mouse-pointer-2] block size-4" aria-hidden="true" />
				</button>
				<button
					type="button"
					className={`otv-bar-btn otv-editor-toggle${activeTool === "pan" ? " active" : ""}`}
					title={t("canvas.tool.pan")}
					aria-label={t("canvas.tool.pan")}
					aria-pressed={activeTool === "pan"}
					data-testid="canvas-dock-tool-pan"
					onClick={() => {
						onToolChange("pan");
						closePopover();
					}}
				>
					<span className="icon-[lucide--hand] block size-4" aria-hidden="true" />
				</button>

				<span className="otv-canvas-bottom-bar-sep" aria-hidden="true" />

				{onInputModeChange ? (
					<div className="otv-bar-anchor">
						<button
							type="button"
							className="otv-bar-btn otv-bar-icon-trigger otv-editor-toggle"
							title={t("canvas.input.device")}
							aria-label={t("canvas.input.device")}
							aria-haspopup="menu"
							aria-expanded={openPopover === "input"}
							data-testid="canvas-input-mode-btn"
							onClick={() => togglePopover("input")}
						>
							<span className="icon-[lucide--sliders-horizontal] block size-4" aria-hidden="true" />
						</button>
						{openPopover === "input" ? (
							<div
								ref={popoverRef}
								role="menu"
								tabIndex={-1}
								aria-label={t("canvas.input.device")}
								className="otv-popover otv-canvas-dock-popover"
								data-testid="canvas-dock-input-popover"
								onKeyDown={onPopoverKeyDown}
							>
								{(['auto', 'trackpad', 'mouse'] as const).map((mode) => (
									<button
										key={mode}
										type="button"
										role="menuitemradio"
										aria-checked={inputMode === mode}
										className={`otv-mention-item${inputMode === mode ? " active" : ""}`}
										data-testid={`canvas-input-mode-option-${mode}`}
										onClick={() => {
											onInputModeChange(mode);
											closePopover();
										}}
									>
										<span className="otv-mention-item-label">
											<span
												className={`${mode === "trackpad" ? "icon-[lucide--laptop]" : mode === "mouse" ? "icon-[lucide--mouse]" : "icon-[lucide--scale]"} block size-3.5`}
												aria-hidden="true"
											/>
											<span>{t(`canvas.input.${mode}`)}</span>
										</span>
										{inputMode === mode ? (
											<span className="icon-[lucide--check] block size-3.5" aria-hidden="true" />
										) : null}
									</button>
								))}
							</div>
						) : null}
					</div>
				) : null}

				<span className="otv-canvas-bottom-bar-sep" aria-hidden="true" />

				{onViewModeChange ? (
					<>
						<div className="otv-bar-anchor">
							<button
								ref={(element) => {
									triggerRefs.current.view = element;
								}}
								type="button"
								className="otv-bar-btn otv-bar-icon-trigger otv-editor-toggle"
								title={t("canvas.view.switch")}
								aria-label={t("canvas.view.switch")}
								aria-haspopup="menu"
								aria-expanded={openPopover === "view"}
								data-testid="canvas-dock-view-trigger"
								onClick={() => togglePopover("view")}
							>
								<span className={`${viewIconClass} block size-4`} aria-hidden="true" />
								<span className="otv-bar-view-label otv-sr-only">{t(viewLabelKey)}</span>
							</button>
							{openPopover === "view" ? (
								<div
									ref={popoverRef}
									role="menu"
									tabIndex={-1}
									aria-label={t("canvas.view.switch")}
									className="otv-popover otv-canvas-dock-popover"
									data-testid="canvas-dock-view-popover"
									onKeyDown={onPopoverKeyDown}
								>
									<button
										type="button"
										role="menuitemradio"
										aria-checked={viewMode === "canvas"}
										className={`otv-mention-item${viewMode === "canvas" ? " active" : ""}`}
										data-testid="canvas-view-canvas"
										onClick={() => {
											closePopover();
											onViewModeChange("canvas");
										}}
									>
										<span className="otv-mention-item-label">
											<span className="icon-[lucide--workflow] block size-3.5" aria-hidden="true" />
											<span>{t("canvas.view.canvas")}</span>
										</span>
										{viewMode === "canvas" ? (
											<span className="icon-[lucide--check] block size-3.5" aria-hidden="true" />
										) : null}
									</button>
									<button
										type="button"
										role="menuitemradio"
										aria-checked={viewMode === "storyboard"}
										className={`otv-mention-item${viewMode === "storyboard" ? " active" : ""}`}
										data-testid="canvas-view-storyboard"
										onClick={() => {
											closePopover();
											onViewModeChange("storyboard");
										}}
									>
										<span className="otv-mention-item-label">
											<span className="icon-[lucide--clapperboard] block size-3.5" aria-hidden="true" />
											<span>{t("canvas.view.storyboard")}</span>
										</span>
										{viewMode === "storyboard" ? (
											<span className="icon-[lucide--check] block size-3.5" aria-hidden="true" />
										) : null}
									</button>
									{onOpenInteractive ? (
										<button
											type="button"
											role="menuitemradio"
											aria-checked={false}
											className="otv-mention-item"
											data-testid="canvas-view-interactive"
											onClick={() => {
												closePopover();
												onOpenInteractive();
											}}
										>
											<span className="otv-mention-item-label">
												<span className="icon-[lucide--git-branch] block size-3.5" aria-hidden="true" />
												<span>{t("canvas.view.interactive")}</span>
											</span>
										</button>
									) : null}
								</div>
							) : null}
						</div>
					</>
				) : null}

				{onAutoLayout ? (
					<button
						type="button"
						className="otv-bar-btn otv-editor-toggle"
						title={t("canvas.action.autoLayout")}
						aria-label={t("canvas.action.autoLayout")}
						data-testid="canvas-auto-layout-btn"
						onClick={() => {
							closePopover();
							onAutoLayout();
						}}
					>
						<span className="icon-[lucide--layout-grid] block size-4" aria-hidden="true" />
					</button>
				) : null}

				<span className="otv-canvas-bottom-bar-sep" aria-hidden="true" />

				<div className="otv-bar-anchor">
					<button
						ref={(element) => {
							triggerRefs.current.zoom = element;
						}}
						type="button"
						className="otv-bar-btn otv-bar-zoom-btn otv-editor-toggle"
						title={t("canvas.zoom.label")}
						aria-label={t("canvas.zoom.current", { percent: clampedZoom })}
						aria-haspopup="dialog"
						aria-expanded={openPopover === "zoom"}
						data-testid="canvas-dock-zoom-trigger"
						onClick={() => togglePopover("zoom")}
					>
						<span>{clampedZoom}%</span>
						<span className="icon-[lucide--chevron-down] block size-2.5" aria-hidden="true" />
					</button>
					{openPopover === "zoom" ? (
						<div
							ref={popoverRef}
							role="dialog"
							tabIndex={-1}
							aria-label={t("canvas.zoom.label")}
							className="otv-popover otv-canvas-dock-popover otv-zoom-popover"
							data-testid="canvas-dock-zoom-popover"
							onKeyDown={onPopoverKeyDown}
						>
							<div className="otv-zoom-popover-head">
								<span className="otv-subtle">{t("canvas.zoom.label")}</span>
								<span className="otv-zoom-value">{clampedZoom}%</span>
							</div>
							<input
								type="range"
								className="otv-zoom-slider"
								min={ZOOM_MIN}
								max={ZOOM_MAX}
								step={5}
								value={clampedZoom}
								aria-label={t("canvas.zoom.current", { percent: clampedZoom })}
								data-testid="canvas-dock-zoom-slider"
								onChange={(event) => onSetZoom?.(Number(event.target.value))}
							/>
							<div className="otv-canvas-dock-divider" role="separator" />
							{ZOOM_PRESETS.map((preset) => (
								<button
									key={preset}
									type="button"
									className={`otv-mention-item${clampedZoom === preset ? " active" : ""}`}
									data-testid={`canvas-dock-zoom-preset-${preset}`}
									onClick={() => {
										onSetZoom?.(preset);
										closePopover();
									}}
								>
									<span className="otv-mention-item-label">
										<span>{preset}%</span>
									</span>
									{clampedZoom === preset ? (
										<span className="icon-[lucide--check] block size-3.5" aria-hidden="true" />
									) : null}
								</button>
							))}
							<div className="otv-canvas-dock-divider" role="separator" />
							<button
								type="button"
								className="otv-mention-item"
								data-testid="canvas-dock-zoom-fit"
								onClick={() => {
									closePopover();
									onFitView?.();
								}}
							>
								<span className="otv-mention-item-label">
									<span className="icon-[lucide--expand] block size-3.5" aria-hidden="true" />
									<span>{t("canvas.zoom.fit")}</span>
								</span>
							</button>
							{onToggleMinimap ? (
								<button
									type="button"
									className={`otv-mention-item${minimapVisible ? " active" : ""}`}
									aria-pressed={minimapVisible}
									data-testid="canvas-dock-minimap-toggle"
									onClick={() => {
										onToggleMinimap();
									}}
								>
									<span className="otv-mention-item-label">
										<span className="icon-[lucide--map] block size-3.5" aria-hidden="true" />
										<span>{t("canvas.minimap.toggle")}</span>
									</span>
									{minimapVisible ? (
										<span className="icon-[lucide--check] block size-3.5" aria-hidden="true" />
									) : null}
								</button>
							) : null}
						</div>
					) : null}
				</div>

				{showRun ? (
					<>
						<span className="otv-canvas-bottom-bar-sep" aria-hidden="true" />
						<button
							type="button"
							className="otv-bar-btn otv-bar-run-btn"
							disabled={isRunning || Boolean(effectiveDisabledReason)}
							aria-label={isRunning ? t("canvas.run.running") : runLabel}
							aria-describedby={
								effectiveDisabledReason && !isRunning && !openPopover ? "canvas-run-reason" : undefined
							}
							title={
								effectiveDisabledReason ??
								(isRunning
									? t("canvas.run.running")
									: currentIds
										? t("canvas.run.currentHint")
										: t("canvas.run.hint"))
							}
							data-testid="canvas-run-all-btn"
							onClick={() => {
								closePopover();
								triggerRun();
							}}
						>
							{isRunning ? (
								<span className="icon-[lucide--loader-circle] block size-3.5 animate-spin" aria-hidden="true" />
							) : (
								<span className="icon-[lucide--play] block size-3.5" aria-hidden="true" />
							)}
							<span className="otv-bar-run-label">
								{isRunning ? t("canvas.run.running") : runLabel}
							</span>
						</button>
						{hasOtherBranches && currentIds ? (
							<div className="otv-bar-anchor">
								<button
									ref={(element) => {
										triggerRefs.current.run = element;
									}}
									type="button"
									className="otv-bar-btn otv-bar-icon-trigger otv-editor-toggle"
									aria-label={t("canvas.run.scope")}
									title={t("canvas.run.scope")}
									aria-haspopup="menu"
									aria-expanded={openPopover === "run"}
									data-testid="director-run-options"
									onClick={() => togglePopover("run")}
								>
									<span className="icon-[lucide--chevron-down] block size-3.5" aria-hidden="true" />
								</button>
								{openPopover === "run" ? (
									<div
										ref={popoverRef}
										role="menu"
										tabIndex={-1}
										aria-label={t("canvas.run.scope")}
										className="otv-popover otv-canvas-dock-popover"
										data-testid="director-run-menu"
										onKeyDown={onPopoverKeyDown}
									>
										<p
											className="otv-subtle"
											style={{ margin: "0 0 var(--od-space-8)", fontSize: "var(--od-text-xs)" }}
										>
											{t("canvas.run.allWarning")}
										</p>
										<button
											type="button"
											role="menuitem"
											className="otv-mention-item"
											data-testid="director-run-all"
											disabled={isRunning || Boolean(allDisabledReason)}
											title={allDisabledReason}
											onClick={() => {
												closePopover();
												onRunAll?.();
											}}
										>
											<span className="otv-mention-item-label">
												{t("canvas.run.allCount", { count: nodeCount })}
											</span>
										</button>
										{allDisabledReason ? (
											<p className="otv-subtle" role="status">
												{allDisabledReason}
											</p>
										) : null}
									</div>
								) : null}
							</div>
						) : null}
					</>
				) : null}
			</div>
		</div>
	);
}
