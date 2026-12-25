import { useTranslation } from "@astravia-org/plugin-sdk";
import { type KeyboardEvent as ReactKeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ContentCanvasState } from "../project/repository";
import type { ContentProjectHistoryView } from "../project/history";
import type { ContentProjectDocument } from "../project/types";
import type { ContentWorkspaceSaveState } from "../project/workspace";
import { createContentProjectMenuSummary } from "./project-menu-summary";
import { ConfirmDialog } from "./ConfirmDialog";

export interface CanvasSubBarProps {
	project: ContentProjectDocument;
	canvasState: ContentCanvasState;
	history: ContentProjectHistoryView;
	onSwitchCanvas: (canvasId: string) => void;
	onCreateCanvas: (name: string) => void;
	onRenameCanvas: (canvasId: string, name: string) => void;
	onDeleteCanvas: (canvasId: string) => void | Promise<void>;
	onUndo: () => void;
	onRedo: () => void;
	onFitContent: () => void;
	onFocusNodes: (nodeIds: readonly string[]) => void;
	onResetZoom: () => void;
	onOpenSettings: () => void;
	onOpenStudio?: () => void;
	onOpenRemake?: () => void;
	onOpenEditor?: () => void;
	onSaveTemplate?: (name: string) => void;
	onExport?: () => void;
	branchCompareSummary?: { current: number; other: number } | null;
	onOpenBranchCompare?: () => void;
	saveState?: ContentWorkspaceSaveState;
	onRetrySave?: () => void | Promise<void>;
	onCancelJob?: (jobId: string) => void | Promise<void>;
}

export function CanvasSubBar({
	project,
	canvasState,
	history,
	onSwitchCanvas,
	onCreateCanvas,
	onRenameCanvas,
	onDeleteCanvas,
	onUndo,
	onRedo,
	onFitContent,
	onFocusNodes,
	onResetZoom,
	onOpenSettings,
	onOpenStudio,
	onOpenRemake,
	onOpenEditor,
	onSaveTemplate,
	onExport,
	branchCompareSummary = null,
	onOpenBranchCompare,
	saveState,
	onRetrySave,
	onCancelJob,
}: CanvasSubBarProps) {
	const { t } = useTranslation();
	const rootRef = useRef<HTMLDivElement>(null);
	const switcherBtnRef = useRef<HTMLButtonElement>(null);
	const moreBtnRef = useRef<HTMLButtonElement>(null);
	const jobsBtnRef = useRef<HTMLButtonElement>(null);
	const [switcherOpen, setSwitcherOpen] = useState(false);
	const [moreOpen, setMoreOpen] = useState(false);
	const [jobsOpen, setJobsOpen] = useState(false);
	const [templateOpen, setTemplateOpen] = useState(false);
	const [templateName, setTemplateName] = useState("");
	const [editingId, setEditingId] = useState<string | null>(null);
	const [editingName, setEditingName] = useState("");
	const [pendingDelete, setPendingDelete] = useState<{
		canvasId: string;
		name: string;
		index: number;
		isActive: boolean;
		nodeCount: number;
	} | null>(null);
	const [deleteLoading, setDeleteLoading] = useState(false);
	const [deleteError, setDeleteError] = useState<string | null>(null);

	const canvases = canvasState.canvases;
	const summary = useMemo(() => createContentProjectMenuSummary(project, []), [project]);
	const activeJobCount = summary.activeJobNodeIds.length;
	const failedJobCount = summary.failedJobNodeIds.length;
	const jobNodeNames = useMemo(
		() => new Map(project.graph.nodes.map((node) => [node.id, node.name])),
		[project.graph.nodes],
	);
	const displayJobs = useMemo(() => {
		const active = project.jobs
			.filter((job) => job.status === "queued" || job.status === "running")
			.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
		const terminal = project.jobs
			.filter((job) => job.status !== "queued" && job.status !== "running")
			.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
		return [...active, ...terminal.slice(0, Math.max(0, 8 - active.length))];
	}, [project.jobs]);

	const displayName = useCallback(
		(name: string, index: number) => {
			const trimmed = name.trim();
			if (trimmed) return trimmed;
			if (index === 0 && canvases[0]?.id === "default") return t("canvas.tabs.defaultName");
			return t("canvas.tabs.newName", { index: index + 1 });
		},
		[canvases, t],
	);
	const activeCanvas = canvases.find((canvas) => canvas.id === canvasState.activeCanvasId) ?? canvases[0];
	const activeIndex = Math.max(
		0,
		canvases.findIndex((canvas) => canvas.id === activeCanvas?.id),
	);
	const activeName = activeCanvas ? displayName(activeCanvas.name, activeIndex) : "";
	const displayNameCounts = useMemo(() => {
		const counts = new Map<string, number>();
		canvases.forEach((canvas, index) => {
			const name = displayName(canvas.name, index);
			counts.set(name, (counts.get(name) ?? 0) + 1);
		});
		return counts;
	}, [canvases, displayName]);

	const closePopovers = useCallback((options?: { focusTrigger?: boolean }) => {
		const returnToSwitcher = switcherOpen;
		const returnToMore = moreOpen;
		const returnToJobs = jobsOpen;
		setSwitcherOpen(false);
		setMoreOpen(false);
		setJobsOpen(false);
		setTemplateOpen(false);
		setEditingId(null);
		if (options?.focusTrigger) {
			if (returnToSwitcher) switcherBtnRef.current?.focus();
			else if (returnToMore) moreBtnRef.current?.focus();
			else if (returnToJobs) jobsBtnRef.current?.focus();
		}
	}, [jobsOpen, moreOpen, switcherOpen]);

	useEffect(() => {
		if (!switcherOpen && !moreOpen && !jobsOpen) return;
		const onPointerDown = (event: PointerEvent) => {
			const target = event.target;
			if (!(target instanceof Element)) {
				closePopovers();
				return;
			}
			// Clicks inside the open popover or on its trigger are handled by the buttons themselves.
			if (target.closest(".otv-subbar-popover")) return;
			if (target.closest('[data-testid="canvas-switcher-btn"]') || target.closest('[data-testid="canvas-current-btn"]') || target.closest('[data-testid="subbar-more-btn"]') || target.closest('[data-testid="subbar-jobs-pill"]')) return;
			// Any other click, including other buttons in the same sub-bar, closes the popover.
			closePopovers();
		};
		const onKeyDown = (event: KeyboardEvent) => {
			// Esc inside the inline rename field only cancels the rename, not the whole popover.
			if (event.key !== "Escape" || editingId !== null) return;
			closePopovers({ focusTrigger: true });
		};
		document.addEventListener("pointerdown", onPointerDown, true);
		document.addEventListener("keydown", onKeyDown);
		return () => {
			document.removeEventListener("pointerdown", onPointerDown, true);
			document.removeEventListener("keydown", onKeyDown);
		};
	}, [closePopovers, editingId, jobsOpen, moreOpen, switcherOpen]);

	const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
		if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
		const items = Array.from(
			event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])'),
		);
		if (items.length === 0) return;
		event.preventDefault();
		const current = items.indexOf(document.activeElement as HTMLButtonElement);
		let next = current;
		if (event.key === "ArrowDown") next = current < 0 ? 0 : (current + 1) % items.length;
		if (event.key === "ArrowUp") next = current <= 0 ? items.length - 1 : current - 1;
		if (event.key === "Home") next = 0;
		if (event.key === "End") next = items.length - 1;
		items[next]?.focus();
	};

	const handleCreate = useCallback(() => {
		onCreateCanvas(t("canvas.tabs.newName", { index: canvases.length + 1 }));
	}, [canvases.length, onCreateCanvas, t]);

	const commitRename = useCallback(() => {
		if (!editingId) return;
		const next = editingName.trim();
		const current = canvases.find((canvas) => canvas.id === editingId);
		setEditingId(null);
		setEditingName("");
		if (!current || !next || next === current.name) return;
		onRenameCanvas(editingId, next);
	}, [canvases, editingId, editingName, onRenameCanvas]);

	const toggleSwitcher = useCallback(() => {
		setMoreOpen(false);
		setJobsOpen(false);
		setTemplateOpen(false);
		setSwitcherOpen((open) => !open);
	}, []);

	const closeDeleteDialog = useCallback(() => {
		setPendingDelete(null);
		setDeleteError(null);
		setDeleteLoading(false);
		switcherBtnRef.current?.focus();
	}, []);

	const confirmDelete = useCallback(async () => {
		if (!pendingDelete || deleteLoading) return;
		setDeleteLoading(true);
		setDeleteError(null);
		try {
			await onDeleteCanvas(pendingDelete.canvasId);
			setDeleteLoading(false);
			setPendingDelete(null);
			setDeleteError(null);
			switcherBtnRef.current?.focus();
		} catch (error) {
			setDeleteLoading(false);
			setDeleteError(error instanceof Error ? error.message : String(error));
		}
	}, [deleteLoading, onDeleteCanvas, pendingDelete]);

	const deleteNodeCount = pendingDelete?.nodeCount ?? 0;
	const deleteDescription = pendingDelete
		? deleteNodeCount === 0
			? t("subbar.canvas.deleteImpactEmpty")
			: deleteNodeCount === 1
				? t("subbar.canvas.deleteImpactSingle")
				: t("subbar.canvas.deleteImpactPlural", { count: deleteNodeCount })
		: "";

	const anyPopoverOpen = switcherOpen || moreOpen || jobsOpen;
	const saveLabel =
		saveState === "saving"
			? t("subbar.sync.saving")
			: saveState === "error"
				? t("subbar.sync.error")
				: t("subbar.sync.saved");

	return (
		<>
			<div
				ref={rootRef}
				className="otv-row2"
			data-testid="canvas-sub-bar"
			data-popover-open={anyPopoverOpen ? "true" : undefined}
		>
			<div className="otv-row2-inner">
				<div className="otv-row2-left">
					{activeCanvas ? (
						<button
							type="button"
							className="otv-current-canvas"
							aria-label={t("subbar.canvas.switch")}
							aria-haspopup="menu"
							aria-expanded={switcherOpen}
							title={activeName}
							data-testid="canvas-current-btn"
							onClick={toggleSwitcher}
						>
							<span className="icon-[lucide--frame] block size-3.5 shrink-0" aria-hidden="true" />
							<span className="otv-tab-label">{activeName}</span>
							<span className="icon-[lucide--chevron-down] block size-3 shrink-0 opacity-60" aria-hidden="true" />
						</button>
					) : null}
					<button
						type="button"
						className="otv-subbar-btn otv-canvas-action"
						aria-label={t("canvas.tabs.add")}
						title={t("canvas.tabs.add")}
						data-testid="add-canvas-btn"
						onClick={handleCreate}
					>
						<span className="icon-[lucide--plus] block size-4" aria-hidden="true" />
					</button>
					<div className="otv-subbar-anchor" data-align="start">
						<button
							ref={switcherBtnRef}
							type="button"
							className="otv-subbar-btn otv-canvas-action"
							aria-label={t("subbar.canvas.switch")}
							aria-haspopup="menu"
							aria-expanded={switcherOpen}
							title={t("subbar.canvas.switch")}
							data-testid="canvas-switcher-btn"
							onClick={toggleSwitcher}
						>
							<span className="icon-[lucide--list] block size-4" aria-hidden="true" />
						</button>
						{switcherOpen ? (
							<div
								className="otv-popover otv-subbar-popover otv-canvas-switcher-popover"
								data-testid="canvas-switcher-popover"
							>
								<div className="otv-canvas-switcher-title">{t("subbar.canvas.all")}</div>
								{canvases.map((canvas, index) => {
									const isActive = canvas.id === activeCanvas?.id;
									const name = displayName(canvas.name, index);
									const editing = editingId === canvas.id;
									return (
										<div
											key={canvas.id}
											className={`otv-form-row otv-canvas-switcher-row${isActive ? " active" : ""}`}
										>
											{editing ? (
												<input
													// biome-ignore lint/a11y/noAutofocus: rename field opens on explicit action
													autoFocus
													className="otv-canvas-switcher-rename-input"
													value={editingName}
													aria-label={t("canvas.tabs.rename")}
													onChange={(event) => setEditingName(event.target.value)}
													onBlur={commitRename}
													onKeyDown={(event) => {
														if (event.key === "Enter") {
															event.preventDefault();
															commitRename();
														} else if (event.key === "Escape") {
															event.preventDefault();
															setEditingId(null);
															setEditingName("");
														}
													}}
												/>
											) : (
												<button
													type="button"
													className="otv-canvas-switcher-item"
													aria-current={isActive ? "page" : undefined}
													title={name}
													data-testid={`canvas-menu-item-${canvas.id}`}
													onClick={() => {
														closePopovers({ focusTrigger: true });
														if (!isActive) onSwitchCanvas(canvas.id);
													}}
												>
													<span className="otv-canvas-switcher-name-group">
														<span
															className="icon-[lucide--frame] block size-3.5"
															aria-hidden="true"
														/>
														<span className="otv-tab-label">{name}</span>
														{(displayNameCounts.get(name) ?? 0) > 1 ? (
															<span className="otv-canvas-switcher-ordinal">#{index + 1}</span>
														) : null}
													</span>
													{typeof canvas.nodeCount === "number" || isActive ? (
														<span className="otv-canvas-switcher-count">{isActive ? project.graph.nodes.length : canvas.nodeCount}</span>
													) : null}
												</button>
											)}
											{!editing ? (
												<button
													type="button"
													className="otv-subbar-icon-btn"
													title={t("canvas.tabs.rename")}
													aria-label={t("canvas.tabs.rename")}
													data-testid={`rename-canvas-btn-${canvas.id}`}
													onClick={() => {
														setEditingId(canvas.id);
														setEditingName(canvas.name);
													}}
												>
													<span className="icon-[lucide--pencil] block size-3.5" aria-hidden="true" />
												</button>
											) : null}
											{canvases.length > 1 && !editing ? (
												<button
													type="button"
													className="otv-subbar-icon-btn"
													title={t("canvas.tabs.delete")}
													aria-label={t("canvas.tabs.delete")}
													data-testid={`delete-canvas-btn-${canvas.id}`}
													onClick={() => {
														const nodeCount = isActive ? project.graph.nodes.length : canvas.nodeCount;
														setSwitcherOpen(false);
														setEditingId(null);
														setDeleteError(null);
														setPendingDelete({
															canvasId: canvas.id,
															name,
															index,
															isActive,
															nodeCount: typeof nodeCount === "number" ? nodeCount : 0,
														});
													}}
												>
													<span className="icon-[lucide--trash-2] block size-3.5" aria-hidden="true" />
												</button>
											) : null}
										</div>
									);
								})}
							</div>
						) : null}
					</div>
				</div>

				<div className="otv-row2-right">
					<button
						type="button"
						className="otv-subbar-icon-btn otv-subbar-undo-btn"
						disabled={!history.canUndo}
						title={t("subbar.action.undo")}
						aria-label={t("subbar.action.undo")}
						data-testid="undo-btn"
						onClick={onUndo}
					>
						<span className="icon-[lucide--undo-2] block size-4" aria-hidden="true" />
					</button>
					<button
						type="button"
						className="otv-subbar-icon-btn otv-subbar-redo-btn"
						disabled={!history.canRedo}
						title={t("subbar.action.redo")}
						aria-label={t("subbar.action.redo")}
						data-testid="redo-btn"
						onClick={onRedo}
					>
						<span className="icon-[lucide--redo-2] block size-4" aria-hidden="true" />
					</button>
					{saveState ? (
						saveState === "error" && onRetrySave ? (
							<button
								type="button"
								className="otv-subbar-sync-pill is-error"
								title={`${t("subbar.sync.error")} · ${t("subbar.sync.retry")}`}
								data-testid="subbar-sync-retry"
								onClick={() => void onRetrySave()}
							>
								<span className="otv-sync-dot" aria-hidden="true" />
								<span className="otv-hide-label-md">
									{t("subbar.sync.error")} · {t("subbar.sync.retry")}
								</span>
							</button>
						) : (
							<span
								className={`otv-subbar-sync-pill${saveState === "saving" ? " is-syncing" : ""}`}
								role="status"
								aria-label={saveLabel}
								title={saveLabel}
								data-testid="subbar-sync-pill"
							>
								<span className="otv-sync-dot" aria-hidden="true" />
								<span className="otv-hide-label-md">{saveLabel}</span>
							</span>
						)
					) : null}
					<div className="otv-subbar-anchor">
						<button
							ref={jobsBtnRef}
							type="button"
							className={`otv-badge otv-subbar-jobs-pill${
								activeJobCount > 0 ? " otv-badge-accent otv-subbar-jobs-running" : " otv-subbar-jobs-idle"
							}`}
							title={
								activeJobCount > 0
									? t("subbar.jobs.active", { count: activeJobCount })
									: t("subbar.jobs.idle")
							}
							aria-label={
								activeJobCount > 0
									? t("subbar.jobs.active", { count: activeJobCount })
									: t("subbar.jobs.idle")
							}
							aria-haspopup="menu"
							aria-expanded={jobsOpen}
							data-testid="subbar-jobs-pill"
							onClick={() => {
								setSwitcherOpen(false);
								setMoreOpen(false);
								setTemplateOpen(false);
								setJobsOpen((open) => !open);
							}}
						>
							<span className="icon-[lucide--activity] block size-3.5" aria-hidden="true" />
							{activeJobCount > 0 ? (
								<span className="otv-subbar-jobs-count" data-testid="subbar-jobs-count">
									{activeJobCount}
								</span>
							) : null}
							<span className="otv-hide-label-md">
								{activeJobCount > 0
									? t("subbar.jobs.active", { count: activeJobCount })
									: t("subbar.jobs.idle")}
							</span>
						</button>
						{jobsOpen ? (
							<div
								role="menu"
								className="otv-popover otv-subbar-popover otv-subbar-jobs-popover"
								aria-label={t("subbar.jobs.idle")}
								data-testid="subbar-jobs-popover"
								onKeyDown={onMenuKeyDown}
							>
								<div role="presentation" className="otv-subbar-menu-label">
									{t("subbar.jobs.idle")}
								</div>
								{displayJobs.length === 0 ? (
									<p className="otv-subbar-jobs-empty">{t("subbar.jobs.empty")}</p>
								) : (
									displayJobs.map((job) => {
										const activeJob = job.status === "queued" || job.status === "running";
										const statusLabel =
											job.status === "cancelled"
												? t("subbar.jobs.cancelled")
												: t(`subbar.jobs.status.${job.status}`);
										return (
											<div
												key={job.id}
												className={`otv-subbar-job${activeJob ? " is-active" : ""}`}
												data-testid={`subbar-job-item-${job.id}`}
												data-status={job.status}
											>
												<button
													type="button"
													role="menuitem"
													className="otv-subbar-job-main"
													title={t("subbar.jobs.focus")}
													onClick={() => {
														closePopovers({ focusTrigger: true });
														onFocusNodes([job.nodeId]);
													}}
												>
													<span className="otv-subbar-job-name">
														{jobNodeNames.get(job.nodeId) ?? job.nodeId}
													</span>
													<span className="otv-subbar-job-meta">
														{statusLabel}
														{job.status === "running" && job.progress > 0
															? ` · ${Math.round(job.progress * 100)}%`
															: ""}
													</span>
													{job.error ? (
														<span className="otv-subbar-job-error">{job.error}</span>
													) : null}
												</button>
												{activeJob && onCancelJob ? (
													<button
														type="button"
														role="menuitem"
														className="otv-subbar-icon-btn otv-subbar-job-cancel"
														title={t("subbar.jobs.cancel")}
														aria-label={t("subbar.jobs.cancel")}
														data-testid={`subbar-job-cancel-${job.id}`}
														onClick={() => void onCancelJob(job.id)}
													>
														<span className="icon-[lucide--x] block size-3.5" aria-hidden="true" />
													</button>
												) : null}
											</div>
										);
									})
								)}
							</div>
						) : null}
					</div>
					{onExport ? (
						<button
							type="button"
							className="otv-subbar-btn otv-subbar-label-actions otv-subbar-export-btn"
							title={t("subbar.action.export")}
							aria-label={t("subbar.action.export")}
							data-testid="subbar-export-btn"
							onClick={onExport}
						>
							<span className="icon-[lucide--download] block size-4" aria-hidden="true" />
							<span className="otv-hide-label-md">{t("subbar.action.export")}</span>
						</button>
					) : null}
					<div className="otv-subbar-anchor">
						<button
							ref={moreBtnRef}
							type="button"
							className="otv-subbar-icon-btn otv-subbar-more-btn"
							aria-label={t("subbar.more")}
							aria-haspopup="menu"
							aria-expanded={moreOpen}
							title={t("subbar.more")}
							data-testid="subbar-more-btn"
							onClick={() => {
								setSwitcherOpen(false);
								setTemplateOpen(false);
								setMoreOpen((open) => !open);
							}}
						>
							<span className="icon-[lucide--ellipsis] block size-4" aria-hidden="true" />
						</button>
						{moreOpen ? (
							<div role="menu" className="otv-popover otv-subbar-popover otv-subbar-more-menu" onKeyDown={onMenuKeyDown}>
								<div role="presentation" className="otv-subbar-menu-label">{t("projectMenu.section.canvas")}</div>
								<button
									type="button"
									role="menuitem"
									className="otv-subbar-menu-item"
									disabled={summary.nodeCount === 0}
									onClick={() => {
										closePopovers({ focusTrigger: true });
										onFitContent();
									}}
								>
									{t("projectMenu.action.fitContent")}
								</button>
								<button
									type="button"
									role="menuitem"
									className="otv-subbar-menu-item"
									onClick={() => {
										closePopovers({ focusTrigger: true });
										onResetZoom();
									}}
								>
									<span>{t("projectMenu.action.resetZoom")}</span>
									<span className="otv-subbar-menu-meta">{t("projectMenu.zoom.default")}</span>
								</button>
								{onOpenBranchCompare ? (
									<>
										<div role="separator" className="otv-subbar-menu-sep" />
										<div role="presentation" className="otv-subbar-menu-label">
											{t("projectMenu.section.branch")}
										</div>
										<button
											type="button"
											role="menuitem"
											className="otv-subbar-menu-item"
											data-testid="subbar-branch-compare-btn"
											disabled={!branchCompareSummary}
											onClick={() => {
												closePopovers({ focusTrigger: true });
												onOpenBranchCompare();
											}}
										>
											<span className="otv-subbar-menu-item-main">
												<span className="icon-[lucide--git-branch] block size-3.5" aria-hidden="true" />
												<span>{t("projectMenu.action.branchCompare")}</span>
											</span>
											{branchCompareSummary ? (
												<span className="otv-subbar-menu-meta">
													{t("projectMenu.branchCompareMeta", {
														current: branchCompareSummary.current,
														other: branchCompareSummary.other,
													})}
												</span>
											) : null}
										</button>
									</>
								) : null}
								<div role="separator" className="otv-subbar-menu-sep" />
								<div role="presentation" className="otv-subbar-menu-label">{t("projectMenu.section.jobs")}</div>
								<button
									type="button"
									role="menuitem"
									className="otv-subbar-menu-item"
									disabled={activeJobCount === 0}
									onClick={() => {
										closePopovers({ focusTrigger: true });
										onFocusNodes(summary.activeJobNodeIds);
									}}
								>
									<span>{t("projectMenu.action.activeJobs")}</span>
									<span className="otv-subbar-menu-meta">{activeJobCount}</span>
								</button>
								<button
									type="button"
									role="menuitem"
									className="otv-subbar-menu-item"
									disabled={failedJobCount === 0}
									onClick={() => {
										closePopovers({ focusTrigger: true });
										onFocusNodes(summary.failedJobNodeIds);
									}}
								>
									<span>{t("projectMenu.action.failedJobs")}</span>
									<span className="otv-subbar-menu-meta">{failedJobCount}</span>
								</button>
								<div role="separator" className="otv-subbar-menu-sep" />
								<div role="presentation" className="otv-subbar-menu-label">{t("projectMenu.section.workspace")}</div>
								<button
									type="button"
									role="menuitem"
									className="otv-subbar-menu-item"
									onClick={() => {
										closePopovers({ focusTrigger: true });
										onOpenStudio?.();
									}}
								>
									{t("projectMenu.action.workspace")}
								</button>
								<button
									type="button"
									role="menuitem"
									className="otv-subbar-menu-item"
									onClick={() => {
										closePopovers({ focusTrigger: true });
										onOpenRemake?.();
									}}
								>
									{t("studio.nav.remake")}
								</button>
								<button
									type="button"
									role="menuitem"
									className="otv-subbar-menu-item"
									onClick={() => {
										closePopovers({ focusTrigger: true });
										onOpenEditor?.();
									}}
								>
									{t("connectionMenu.item.editor")}
								</button>
								{onSaveTemplate ? (
									<>
										<button
											type="button"
											role="menuitem"
											className="otv-subbar-menu-item"
											data-testid="subbar-save-template-btn"
											onClick={() => {
												setTemplateName(project.workflow.title === "Untitled content workflow" ? "" : project.workflow.title);
												setTemplateOpen(true);
											}}
										>
											<span className="icon-[lucide--bookmark-plus] block size-3.5" aria-hidden="true" />
											{t("subbar.action.saveTemplate")}
										</button>
										{templateOpen ? (
											<div className="otv-subbar-template-popover">
												<input
													className="otv-canvas-switcher-rename-input"
													value={templateName}
													placeholder={t("studio.templates.custom.placeholder")}
													aria-label={t("studio.templates.custom.placeholder")}
													onChange={(event) => setTemplateName(event.target.value)}
													onKeyDown={(event) => {
														if (event.key === "Enter" && templateName.trim()) {
															event.preventDefault();
															onSaveTemplate(templateName.trim());
															closePopovers({ focusTrigger: true });
															setTemplateName("");
														}
													}}
												/>
												<button
													type="button"
													className="otv-subbar-menu-item"
													disabled={!templateName.trim()}
													onClick={() => {
														onSaveTemplate(templateName.trim());
														closePopovers({ focusTrigger: true });
														setTemplateName("");
													}}
												>
													{t("studio.templates.custom.save")}
												</button>
											</div>
										) : null}
									</>
								) : null}
								<div role="separator" className="otv-subbar-menu-sep" />
								<button
									type="button"
									role="menuitem"
									className="otv-subbar-menu-item"
									onClick={() => {
										closePopovers({ focusTrigger: true });
										onOpenSettings();
									}}
								>
									{t("projectMenu.action.settings")}
								</button>
							</div>
						) : null}
					</div>
				</div>
			</div>
		</div>
			{pendingDelete ? (
				<ConfirmDialog
					title={t("subbar.canvas.deleteConfirm", { name: pendingDelete.name })}
					message={
						<div className="otv-canvas-delete-summary" data-testid="delete-canvas-confirm-summary">
							<div className="otv-canvas-delete-summary-head">
								<span className="otv-canvas-delete-name">{pendingDelete.name}</span>
								{pendingDelete.isActive ? (
									<span className="otv-canvas-switcher-active-pill">
										{t("subbar.canvas.deleteActiveBadge")}
									</span>
								) : null}
							</div>
							<div className="otv-canvas-delete-meta">
								<span>
									{deleteNodeCount === 0
										? t("subbar.canvas.deleteEmptyCount")
										: deleteNodeCount === 1
											? t("subbar.canvas.deleteSingleCount")
											: t("subbar.canvas.deletePluralCount", { count: deleteNodeCount })}
								</span>
							</div>
							{pendingDelete.isActive ? (
								<p className="otv-canvas-delete-note">{t("subbar.canvas.deleteActiveNotice")}</p>
							) : null}
						</div>
					}
					description={deleteDescription}
					error={deleteError ?? undefined}
					confirmLabel={deleteError ? t("subbar.canvas.deleteRetry") : t("subbar.canvas.deleteTitle")}
					cancelLabel={t("subbar.action.cancel")}
					tone="danger"
					testId="delete-canvas-confirm-dialog"
					loading={deleteLoading}
					loadingLabel={t("subbar.canvas.deleteDeleting")}
					popupAttrs={{ "data-canvas-id": pendingDelete.canvasId }}
					onConfirm={() => void confirmDelete()}
					onCancel={closeDeleteDialog}
				/>
			) : null}
		</>
	);
}
