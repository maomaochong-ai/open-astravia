import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode, type RefObject } from "react";
import { PluginPortal } from "../canvas/PluginPortal";
import { TEMPLATE_STILLS } from "../assets/preview-assets";
import { ConfirmDialog } from "../canvas/ConfirmDialog";
import { useDialogFocus } from "../canvas/use-dialog-focus";
import { Button, IconButton } from "../interactive/ig-ui";
import {
	RiAddLine,
	RiClapperboardLine,
	RiDeleteBinLine,
	RiDownloadLine,
	RiFolderInputLine,
	RiSearchLine,
	RiStackLine,
	RiUploadLine,
} from "../interactive/ig-icons";
import type { ContentCreationPluginRuntime } from "../plugin/runtime";
import type { ContentProjectRegistryEntry } from "../project/registry";
import type { ContentProjectDocument } from "../project/types";
import type { StoredRemakePlan } from "../remake/remake-plan-store";

export type StudioProjectKind = "short-drama" | "comic-drama" | "video";

export interface StudioProjectItem {
	readonly id: string;
	readonly projectId: string;
	readonly cwd: string;
	readonly name: string;
	readonly revision: number;
	readonly updatedAt: string;
	readonly canvasCount: number;
	readonly current: boolean;
	readonly kind: StudioProjectKind;
	readonly description?: string;
	readonly aspectRatio?: string;
	readonly remakeTitle?: string;
	readonly nodeCount: number;
	readonly assetCount: number;
}

export interface StudioProjectsViewProps {
	runtime: ContentCreationPluginRuntime;
	cwd: string | null;
	locale: string;
	onClose: () => void;
	onOpenRemake?: () => void;
	translate: (key: string, params?: Record<string, string | number>) => string;
}

const PLACEHOLDER_PROJECT_TITLES = new Set([
	"untitled",
	"untitled workflow",
	"untitled content workflow",
	"未命名",
	"未命名项目",
	"未命名工作流",
]);

function isPlaceholderProjectTitle(title: string | null | undefined): boolean {
	const normalized = title?.trim().toLowerCase() ?? "";
	return normalized.length === 0 || PLACEHOLDER_PROJECT_TITLES.has(normalized);
}

function folderBasename(cwd: string): string {
	return cwd.replace(/\\/g, "/").split("/").filter(Boolean).pop() || "";
}

function looksLikeId(value: string): boolean {
	return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value) || /^[0-9a-f]{16,}$/i.test(value);
}

const GENERIC_FOLDER_NAMES = new Set(["project", "content-project", "content-projects", "default", "workspace"]);

function humanizeFolderName(value: string): string {
	const trimmed = value.trim();
	if (!trimmed || looksLikeId(trimmed) || GENERIC_FOLDER_NAMES.has(trimmed.toLowerCase())) return "";
	const words = trimmed.split(/[-_\s]+/).filter(Boolean);
	if (words.length === 0) return "";
	return words
		.map((word) => (/^[a-z]/.test(word) ? `${word[0]!.toUpperCase()}${word.slice(1)}` : word))
		.join(" ");
}

function resolveProjectName(
	entryTitle: string | undefined,
	projectTitle: string | undefined,
	cwd: string,
	untitledLabel: string,
): string {
	const folder = folderBasename(cwd);
	if (!isPlaceholderProjectTitle(projectTitle)) return projectTitle!.trim();
	if (!isPlaceholderProjectTitle(entryTitle)) {
		const trimmed = entryTitle!.trim();
		if (trimmed.toLowerCase() === folder.toLowerCase() || (trimmed.includes("-") && !trimmed.includes(" "))) {
			const readable = humanizeFolderName(trimmed);
			if (readable) return readable;
		}
		return trimmed;
	}
	const readableFolder = humanizeFolderName(folder);
	return readableFolder || untitledLabel;
}

async function readFileText(file: File): Promise<string> {
	if (typeof file.text === "function") return await file.text();
	return await new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
		reader.onerror = () => reject(reader.error ?? new Error("file read failed"));
		reader.readAsText(file);
	});
}

function pickAspectRatio(project: ContentProjectDocument | null): string | undefined {
	for (const node of project?.graph?.nodes ?? []) {
		const ratio = node.data?.aspectRatio;
		if (typeof ratio === "string" && ratio.trim()) return ratio.trim();
	}
	return undefined;
}

const SKELETON_DELAY_MS = 180;
const projectsCacheByRuntime = new WeakMap<object, Map<string, StudioProjectItem[]>>();

function readProjectsCache(runtime: ContentCreationPluginRuntime, cwd: string | null): StudioProjectItem[] | null {
	const cache = projectsCacheByRuntime.get(runtime);
	if (!cache) return null;
	return cache.get(cwd ?? "") ?? null;
}

function writeProjectsCache(
	runtime: ContentCreationPluginRuntime,
	cwd: string | null,
	items: StudioProjectItem[],
): void {
	let cache = projectsCacheByRuntime.get(runtime);
	if (!cache) {
		cache = new Map();
		projectsCacheByRuntime.set(runtime, cache);
	}
	cache.set(cwd ?? "", items);
}

export async function loadStudioProjects(
	runtime: ContentCreationPluginRuntime,
	cwd: string | null,
	untitledLabel = "Untitled project",
): Promise<StudioProjectItem[]> {
	const [registry, current] = await Promise.all([
		runtime.listProjects
			? runtime.listProjects().catch(() => [] as readonly ContentProjectRegistryEntry[])
			: Promise.resolve([] as readonly ContentProjectRegistryEntry[]),
		cwd ? runtime.workspace.load(cwd).catch(() => null) : Promise.resolve(null),
	]);
	const entries: ContentProjectRegistryEntry[] = [...registry];
	const register = (entry: ContentProjectRegistryEntry) => {
		const index = entries.findIndex((candidate) => candidate.cwd === entry.cwd);
		if (index >= 0) entries[index] = entry;
		else entries.push(entry);
	};
	if (current && cwd) {
		register({
			cwd,
			projectId: current.projectId,
			title: current.workflow.title,
			revision: current.revision,
			updatedAt: current.updatedAt,
		});
	}
	const items = await Promise.all(
		entries.map(async (entry): Promise<StudioProjectItem> => {
			const project =
				cwd !== null && entry.cwd === cwd && current
					? current
					: await runtime.workspace.load(entry.cwd).catch(() => null);
			const name = resolveProjectName(entry.title, project?.workflow?.title, entry.cwd, untitledLabel);
			const workflowRecord = project?.workflow as (ContentProjectDocument["workflow"] & { description?: unknown }) | undefined;
			const description =
				(typeof workflowRecord?.description === "string" ? workflowRecord.description.trim() : "") ||
				workflowRecord?.objective?.trim() ||
				"";
			const [canvasState, remakePlans, stories] = await Promise.all([
				runtime.workspace.listCanvases
					? runtime.workspace.listCanvases(entry.cwd).catch(() => null)
					: Promise.resolve(null),
				runtime.remakePlans
					? runtime.remakePlans.load(entry.cwd).catch(() => [] as StoredRemakePlan[])
					: Promise.resolve([] as StoredRemakePlan[]),
				runtime.interactiveStories
					? runtime.interactiveStories.load(entry.cwd, name).catch(() => [])
					: Promise.resolve([]),
			]);
			const kind: StudioProjectKind =
				remakePlans.length > 0 ? "short-drama" : stories.length > 0 ? "comic-drama" : "video";
			const aspectRatio = remakePlans[0]?.plan.aspectRatio || pickAspectRatio(project);
			return {
				id: `${entry.projectId}:${entry.cwd}`,
				projectId: entry.projectId,
				cwd: entry.cwd,
				name,
				revision: project?.revision ?? entry.revision,
				updatedAt: project?.updatedAt ?? entry.updatedAt,
				canvasCount: canvasState?.canvases.length ?? 1,
				current: cwd !== null && entry.cwd === cwd,
				kind,
				...(description ? { description } : {}),
				...(aspectRatio ? { aspectRatio } : {}),
				...(remakePlans[0] ? { remakeTitle: remakePlans[0].plan.adaptedTitle || remakePlans[0].name } : {}),
				nodeCount: project?.graph?.nodes?.length ?? 0,
				assetCount: project?.assets?.length ?? 0,
			};
		}),
	);
	return items.sort((left, right) => {
		if (left.current !== right.current) return left.current ? -1 : 1;
		return right.updatedAt.localeCompare(left.updatedAt);
	});
}

const KIND_ORDER: readonly StudioProjectKind[] = ["short-drama", "comic-drama", "video"];

function ProjectFormDialog({
	title,
	description,
	submitLabel,
	cancelLabel,
	busy,
	error,
	onSubmit,
	onCancel,
	testId,
	children,
}: {
	title: string;
	description?: string;
	submitLabel: string;
	cancelLabel: string;
	busy: boolean;
	error?: string | null;
	onSubmit: () => void;
	onCancel: () => void;
	testId: string;
	children: ReactNode;
}) {
	const dialogRef = useDialogFocus<HTMLFormElement>();
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || busy) return;
			event.preventDefault();
			onCancel();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [busy, onCancel]);
	const dialog = (
		<div className="cc-confirm-viewport">
			<div
				className="cc-confirm-backdrop cc-modal-backdrop"
				onPointerDown={(event) => {
					if (!busy && event.target === event.currentTarget) onCancel();
				}}
			/>
			<form
				ref={dialogRef as RefObject<HTMLFormElement>}
				role="dialog"
				aria-modal="true"
				aria-label={title}
				className="cc-popover cc-confirm-dialog cc-project-dialog"
				data-testid={testId}
				onSubmit={(event) => {
					event.preventDefault();
					if (!busy) onSubmit();
				}}
			>
				<div className="cc-confirm-body">
					<h2 className="cc-confirm-title">{title}</h2>
					{description ? <p className="cc-confirm-description">{description}</p> : null}
					{children}
					{error ? <div className="cc-confirm-error">{error}</div> : null}
				</div>
				<footer className="cc-confirm-footer">
					<Button type="button" variant="secondary" size="sm" disabled={busy} onClick={onCancel}>
						{cancelLabel}
					</Button>
					<Button type="submit" variant="primary" size="sm" disabled={busy}>
						{submitLabel}
					</Button>
				</footer>
			</form>
		</div>
	);
	return <PluginPortal>{dialog}</PluginPortal>;
}

export function StudioProjectsView({
	runtime,
	cwd,
	locale,
	onClose,
	onOpenRemake,
	translate: t,
}: StudioProjectsViewProps) {
	const [items, setItems] = useState<StudioProjectItem[] | null>(() => readProjectsCache(runtime, cwd));
	const [skeletonVisible, setSkeletonVisible] = useState(false);
	const [query, setQuery] = useState("");
	const [kindFilter, setKindFilter] = useState<"all" | StudioProjectKind>("all");
	const [busy, setBusy] = useState(false);
	const [dragOver, setDragOver] = useState(false);
	const [dialog, setDialog] = useState<null | "new" | "link">(null);
	const [dialogName, setDialogName] = useState("");
	const [dialogPath, setDialogPath] = useState("");
	const [dialogError, setDialogError] = useState<string | null>(null);
	const [pendingDelete, setPendingDelete] = useState<StudioProjectItem[] | null>(null);
	const [selectedProjectIds, setSelectedProjectIds] = useState<ReadonlySet<string>>(new Set());
	const [deleteError, setDeleteError] = useState<string | null>(null);
	const importInput = useRef<HTMLInputElement>(null);
	const dragDepth = useRef(0);

	const reload = () => {
		let active = true;
		if (!readProjectsCache(runtime, cwd)) setItems((current) => current ?? null);
		void loadStudioProjects(runtime, cwd, t("studio.projects.untitled")).then((next) => {
			writeProjectsCache(runtime, cwd, next);
			if (active) {
				setItems(next);
				setSkeletonVisible(false);
				setSelectedProjectIds((current) => {
					if (current.size === 0) return current;
					const valid = new Set(next.map((item) => item.id));
					const kept = [...current].filter((id) => valid.has(id));
					return kept.length === current.size ? current : new Set(kept);
				});
			}
		});
		return () => {
			active = false;
		};
	};
	// reload reads the current locale's untitled label.
	const reloadForLocale = () => reload();
	useEffect(() => reloadForLocale(), [cwd, runtime, locale]);

	const dateFormat = useMemo(
		() => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", hour12: false }),
		[locale],
	);
	useEffect(() => {
		if (items !== null) {
			setSkeletonVisible(false);
			return;
		}
		const timer = window.setTimeout(() => setSkeletonVisible(true), SKELETON_DELAY_MS);
		return () => window.clearTimeout(timer);
	}, [items]);

	const counts = useMemo(() => {
		const list = items ?? [];
		return {
			all: list.length,
			"short-drama": list.filter((item) => item.kind === "short-drama").length,
			"comic-drama": list.filter((item) => item.kind === "comic-drama").length,
			video: list.filter((item) => item.kind === "video").length,
		};
	}, [items]);
	const trimmed = query.trim().toLowerCase();
	const filtered = (items ?? []).filter(
		(item) =>
			(kindFilter === "all" || item.kind === kindFilter) &&
			(!trimmed ||
				item.name.toLowerCase().includes(trimmed) ||
				item.cwd.toLowerCase().includes(trimmed) ||
				(item.description ?? "").toLowerCase().includes(trimmed)),
	);

	const toggleProjectSelected = (id: string, checked?: boolean) => {
		setSelectedProjectIds((current) => {
			const next = new Set(current);
			const shouldSelect = checked ?? !next.has(id);
			if (shouldSelect) next.add(id);
			else next.delete(id);
			return next;
		});
	};
	const selectAllVisible = (checked: boolean) => {
		setSelectedProjectIds((current) => {
			const next = new Set(current);
			for (const item of filtered) {
				if (checked) next.add(item.id);
				else next.delete(item.id);
			}
			return next;
		});
	};
	const allVisibleSelected = filtered.length > 0 && filtered.every((item) => selectedProjectIds.has(item.id));
	const selectedProjects = (items ?? []).filter((item) => selectedProjectIds.has(item.id));

	const open = (item: StudioProjectItem) => {
		if (!item.current) runtime.openWorkspaceTab?.(item.cwd);
		onClose();
	};

	async function run(action: () => Promise<void>, failureKey: string) {
		if (busy) return;
		setBusy(true);
		try {
			await action();
		} catch (error) {
			runtime.notifyError?.(t(failureKey), error);
		} finally {
			setBusy(false);
		}
	}

	function openNewDialog() {
		setDialogError(null);
		setDialogName("");
		setDialog("new");
	}

	function openLinkDialog() {
		setDialogError(null);
		setDialogName("");
		setDialogPath("");
		setDialog("link");
	}

	function submitNew() {
		const name = dialogName.trim();
		if (!name) return;
		setBusy(true);
		setDialogError(null);
		void runtime
			.createProject(name, cwd)
			.then(() => {
				setDialog(null);
				runtime.notify?.(t("studio.projects.created", { name }));
				onClose();
			})
			.catch((error: unknown) => {
				setDialogError(error instanceof Error ? error.message : String(error));
			})
			.finally(() => setBusy(false));
	}

	async function browseLocalFolder() {
		setDialogError(null);
		try {
			const picked = await runtime.pickLocalFolder?.();
			if (!picked) return;
			setDialogPath(picked);
			setDialogName((previous) =>
				previous.trim() ? previous : picked.replace(/\\/g, "/").split("/").filter(Boolean).pop() ?? "",
			);
		} catch (error) {
			setDialogError(error instanceof Error ? error.message : String(error));
		}
	}

	function submitLink() {
		const path = dialogPath.trim();
		if (!path) return;
		setBusy(true);
		setDialogError(null);
		void runtime
			.linkProjectFolder(path, dialogName.trim() || undefined)
			.then(() => {
				setDialog(null);
				runtime.notify?.(t("studio.projects.linked"));
				onClose();
			})
			.catch((error: unknown) => {
				setDialogError(error instanceof Error ? error.message : String(error));
			})
			.finally(() => setBusy(false));
	}

	async function importFile(file: File) {
		if (!/\.json$/i.test(file.name) && file.type !== "application/json") {
			runtime.notify?.(t("studio.projects.importUnsupported"));
			return;
		}
		await run(async () => {
			const document: unknown = JSON.parse(await readFileText(file));
			const name = file.name.replace(/\.[^.]+$/, "");
			const result = await runtime.importProjectDocument(cwd, document, name);
			runtime.notify?.(t("studio.projects.imported", { name: result.project.workflow.title || name }));
			onClose();
		}, "studio.projects.importFailed");
	}

	function exportProject(item: StudioProjectItem) {
		void run(async () => {
			const saved = await runtime.exportProjectToFile(item.cwd, item.name);
			if (saved) runtime.notify?.(t("studio.projects.exported"));
		}, "studio.projects.exportFailed");
	}

	function confirmDelete() {
		const targets = pendingDelete;
		if (!targets || targets.length === 0) return;
		setBusy(true);
		setDeleteError(null);
		void (async () => {
			try {
				for (const target of targets) {
					await runtime.deleteProject(target.cwd, target.projectId);
				}
				const deletedIds = new Set(targets.map((target) => target.id));
				setPendingDelete(null);
				setSelectedProjectIds((current) =>
					current.size === 0 ? current : new Set([...current].filter((id) => !deletedIds.has(id))),
				);
				runtime.notify?.(
					targets.length === 1
						? t("studio.projects.deleted", { name: targets[0]!.name })
						: t("studio.projects.deletedMany", { count: targets.length }),
				);
				setItems((previous) => previous?.filter((item) => !deletedIds.has(item.id)) ?? previous);
			} catch (error) {
				setDeleteError(error instanceof Error ? error.message : String(error));
			} finally {
				setBusy(false);
			}
		})();
	}

	const onDragEnter = (event: DragEvent<HTMLDivElement>) => {
		if (!Array.from(event.dataTransfer?.types ?? []).includes("Files")) return;
		event.preventDefault();
		dragDepth.current += 1;
		setDragOver(true);
	};
	const onDragOver = (event: DragEvent<HTMLDivElement>) => {
		if (!Array.from(event.dataTransfer?.types ?? []).includes("Files")) return;
		event.preventDefault();
		event.dataTransfer.dropEffect = "copy";
		if (!dragOver) setDragOver(true);
	};
	const onDragLeave = () => {
		dragDepth.current = Math.max(0, dragDepth.current - 1);
		if (dragDepth.current === 0) setDragOver(false);
	};
	const onDrop = (event: DragEvent<HTMLDivElement>) => {
		const files = Array.from(event.dataTransfer?.files ?? []);
		dragDepth.current = 0;
		setDragOver(false);
		if (files.length === 0) return;
		event.preventDefault();
		void importFile(files[0]!);
	};

	return (
		<div
			className="cc-projects-drop-wrap"
			data-drag-over={dragOver || undefined}
			style={{ display: "flex", flexDirection: "column", gap: "var(--od-space-18)" }}
			data-testid="projects-view"
			onDragEnter={onDragEnter}
			onDragOver={onDragOver}
			onDragLeave={onDragLeave}
			onDrop={onDrop}
		>
			{dragOver ? (
				<div className="cc-bundle-drop-overlay" aria-hidden="true">
					<div className="cc-bundle-drop-pill">
						<RiUploadLine size={16} />
						<span>{t("studio.projects.dropHint")}</span>
					</div>
				</div>
			) : null}
			<div className="cc-page-header">
				<h1 className="cc-page-title">{t("studio.projects.title")}</h1>
				<div className="cc-project-header-actions">
					<Button
						variant="secondary"
						size="sm"
						icon={<RiFolderInputLine size={14} />}
						data-testid="projects-link-folder-btn"
						disabled={busy}
						onClick={openLinkDialog}
					>
						{t("studio.projects.linkFolderAction")}
					</Button>
					<Button
						variant="secondary"
						size="sm"
						icon={<RiUploadLine size={14} />}
						data-testid="projects-import-btn"
						disabled={busy}
						onClick={() => importInput.current?.click()}
					>
						{t("studio.projects.importAction")}
					</Button>
					<input
						ref={importInput}
						type="file"
						hidden
						accept=".json,application/json"
						data-testid="projects-import-input"
						onChange={(event) => {
							const file = event.currentTarget.files?.[0];
							event.currentTarget.value = "";
							if (file) void importFile(file);
						}}
					/>
					<Button
						variant="primary"
						size="sm"
						icon={<RiAddLine size={14} />}
						data-testid="projects-new-btn"
						disabled={busy}
						onClick={openNewDialog}
					>
						{t("studio.projects.newAction")}
					</Button>
				</div>
			</div>
			{selectedProjectIds.size > 0 ? (
				<div className="cc-projects-selection" data-testid="projects-selection-bar">
					<label className="cc-projects-select-all">
						<input
							type="checkbox"
							checked={allVisibleSelected}
							ref={(input) => {
								if (input) input.indeterminate = selectedProjectIds.size > 0 && !allVisibleSelected;
							}}
							onChange={(event) => selectAllVisible(event.target.checked)}
							aria-label={t("studio.projects.selectAll")}
							data-testid="projects-select-all"
						/>
						<span>{t("studio.projects.selectAll")}</span>
					</label>
					<span className="cc-projects-selection-count" data-testid="projects-selected-count">
						{t("studio.projects.selectedCount", { count: selectedProjectIds.size })}
					</span>
					<div className="cc-projects-selection-actions">
						<Button
							type="button"
							size="sm"
							variant="ghost"
							data-testid="projects-clear-selection"
							onClick={() => setSelectedProjectIds(new Set())}
						>
							{t("studio.projects.clearSelection")}
						</Button>
						<Button
							type="button"
							size="sm"
							variant="secondary"
							className="cc-projects-delete-selected"
							icon={<RiDeleteBinLine size={13} />}
							disabled={busy || selectedProjects.length === 0}
							data-testid="projects-delete-selected"
							onClick={() => {
								if (selectedProjects.length === 0) return;
								setDeleteError(null);
								setPendingDelete(selectedProjects);
							}}
						>
							{t("studio.projects.deleteSelected")}
						</Button>
					</div>
				</div>
			) : null}
			<div className="cc-filter-bar">
				<div className="cc-od-tabs-scroll" role="group" aria-label={t("studio.projects.filterLabel")}>
					{(["all", ...KIND_ORDER] as const).map((kind) => (
						<Button
							key={kind}
							size="sm"
							variant={kindFilter === kind ? "secondary" : "ghost"}
							aria-pressed={kindFilter === kind}
							data-testid={`projects-filter-${kind}`}
							style={{ borderRadius: "var(--cc-radius-pill)" }}
							onClick={() => setKindFilter(kind)}
						>
							{t(`studio.projects.kind.${kind === "short-drama" ? "shortDrama" : kind === "comic-drama" ? "comicDrama" : kind}`)}
							<span className="ig-filter-count">{counts[kind]}</span>
						</Button>
					))}
				</div>
				<div className="cc-search-wrap" style={{ width: "min(240px, 100%)", maxWidth: "100%" }}>
					<RiSearchLine size={14} className="cc-subtle" />
					<input
						type="text"
						aria-label={t("studio.projects.search")}
						placeholder={t("studio.projects.search")}
						value={query}
						onChange={(event) => setQuery(event.target.value)}
					/>
				</div>
			</div>
			{items === null ? (
				skeletonVisible ? (
					<div className="cc-grid-3" aria-busy="true" data-testid="projects-skeleton">
						{[0, 1, 2, 3, 4, 5].map((index) => (
							<div key={index} className="cc-project-skeleton" aria-hidden="true">
								<div className="cc-project-skeleton-thumb" />
								<div className="cc-project-skeleton-line cc-project-skeleton-line--wide" />
								<div className="cc-project-skeleton-line cc-project-skeleton-line--short" />
							</div>
						))}
					</div>
				) : (
					<div className="cc-projects-pending" aria-busy="true" />
				)
			) : filtered.length === 0 ? (
				<div className="cc-card cc-card-pad" style={{ padding: "var(--od-space-48)", alignItems: "center", gap: "var(--od-space-10)" }}>
					<RiClapperboardLine size={24} className="cc-subtle" />
					<p className="cc-muted" style={{ margin: 0 }}>
						{items.length > 0 ? t("studio.projects.noMatches") : t("studio.projects.empty")}
					</p>
				</div>
			) : (
				<div className="cc-grid-3">
					{filtered.map((item) => {
						const timestamp = dateFormat.format(new Date(item.updatedAt));
						const label = `${item.name} · ${timestamp}`;
						const selected = selectedProjectIds.has(item.id);
						return (
							<article
								key={item.id}
								data-testid={`project-card-${item.id}`}
								data-selected={selected || undefined}
								className={`cc-card cc-project-card${selected ? " is-selected" : ""}`}
							>
								<label
									className="cc-project-select"
									title={t("studio.projects.selectProject")}
									onClick={(event) => event.stopPropagation()}
								>
									<input
										type="checkbox"
										checked={selected}
										aria-label={`${selected ? t("studio.projects.deselectProject") : t("studio.projects.selectProject")} · ${item.name}`}
										data-testid={`project-select-${item.projectId}`}
										disabled={busy}
										onChange={(event) => toggleProjectSelected(item.id, event.target.checked)}
									/>
								</label>
								<button
									type="button"
									className="cc-project-open"
									title={`${item.name}\n${item.cwd}`}
									aria-label={`${t("studio.projects.open")} ${label}`}
									onClick={() => open(item)}
								>
									<div className="cc-media-stage">
										<img
											className="cc-project-cover"
											src={TEMPLATE_STILLS["project-studio"]}
											alt=""
											loading="lazy"
										/>
										{item.aspectRatio ? <span className="cc-media-badge">{item.aspectRatio}</span> : null}
									</div>
									<div className="cc-asset-body">
										<div className="cc-project-title">
											<strong>{item.name}</strong>
										</div>
										{item.description ? (
											<p className="cc-project-desc" title={item.description}>
												{item.description}
											</p>
										) : null}
										<div className="cc-project-meta">
											<time dateTime={item.updatedAt} title={item.cwd}>
												{t("studio.projects.updated", { date: timestamp })}
											</time>
											{item.canvasCount > 1 ? (
												<span>
													<RiStackLine size={12} />
													{t("studio.projects.canvasCount", { count: item.canvasCount })}
												</span>
											) : null}
										</div>
									</div>
								</button>
								{item.remakeTitle ? (
									<button
										type="button"
										className="cc-project-adaptation-link"
										onClick={() => onOpenRemake?.()}
									>
										{t("studio.projects.adaptedFrom", { title: item.remakeTitle })}
									</button>
								) : null}
								<div className="cc-project-actions">
									<IconButton
										variant="ghost"
										size="sm"
										icon={<RiDownloadLine size={14} />}
										title={t("studio.projects.exportProject")}
										aria-label={`${t("studio.projects.exportProject")} ${label}`}
										data-testid={`project-export-${item.projectId}`}
										disabled={busy}
										onClick={() => exportProject(item)}
									/>
									<IconButton
										variant="ghost"
										size="sm"
										icon={<RiDeleteBinLine size={13} />}
										title={t("studio.projects.deleteProject")}
										aria-label={`${t("studio.projects.deleteProject")} ${label}`}
										data-testid={`project-delete-${item.projectId}`}
										disabled={busy}
										onClick={() => {
											setDeleteError(null);
											setPendingDelete([item]);
										}}
									/>
								</div>
							</article>
						);
					})}
				</div>
			)}

			{dialog === "new" ? (
				<ProjectFormDialog
					title={t("studio.projects.new")}
					submitLabel={t("subbar.action.confirm")}
					cancelLabel={t("subbar.action.cancel")}
					busy={busy}
					error={dialogError}
					testId="project-new-dialog"
					onSubmit={submitNew}
					onCancel={() => setDialog(null)}
				>
					<label className="cc-project-dialog-field">
						<span>{t("studio.projects.newNameLabel")}</span>
						<input
							className="cc-input"
							data-testid="project-new-name"
							autoFocus
							value={dialogName}
							placeholder={t("studio.projects.newNamePlaceholder")}
							onChange={(event) => setDialogName(event.target.value)}
						/>
					</label>
				</ProjectFormDialog>
			) : null}
			{dialog === "link" ? (
				<ProjectFormDialog
					title={t("studio.projects.linkFolder")}
					description={t("studio.projects.linkFolderHint")}
					submitLabel={t("subbar.action.confirm")}
					cancelLabel={t("subbar.action.cancel")}
					busy={busy}
					error={dialogError}
					testId="project-link-dialog"
					onSubmit={submitLink}
					onCancel={() => setDialog(null)}
				>
					<div className="cc-project-dialog-field">
						<span>{t("studio.projects.folderPathLabel")}</span>
						<div className="cc-project-dialog-path-row">
							<input
								className="cc-input cc-project-dialog-path-input"
								data-testid="project-link-path"
								autoFocus
								value={dialogPath}
								placeholder={t("studio.projects.folderPathPlaceholder")}
								onChange={(event) => setDialogPath(event.target.value)}
							/>
							<Button
								variant="secondary"
								size="sm"
								data-testid="project-link-browse"
								disabled={busy}
								onClick={() => void browseLocalFolder()}
							>
								{t("studio.projects.chooseFolder")}
							</Button>
						</div>
					</div>
					<label className="cc-project-dialog-field">
						<span>{t("studio.projects.folderNameLabel")}</span>
						<input
							className="cc-input"
							data-testid="project-link-name"
							value={dialogName}
							placeholder={t("studio.projects.folderNamePlaceholder")}
							onChange={(event) => setDialogName(event.target.value)}
						/>
					</label>
				</ProjectFormDialog>
			) : null}
			{pendingDelete && pendingDelete.length > 0 ? (
				<ConfirmDialog
					title={
						pendingDelete.length === 1
							? t("studio.projects.deleteProject")
							: t("studio.projects.deleteSelected")
					}
					message={
						pendingDelete.length === 1
							? t("studio.projects.deleteConfirm", { name: pendingDelete[0]!.name })
							: t("studio.projects.deleteSelectedConfirm", { count: pendingDelete.length })
					}
					error={deleteError ?? undefined}
					confirmLabel={
						pendingDelete.length === 1
							? t("studio.projects.deleteProject")
							: t("studio.projects.deleteSelected")
					}
					cancelLabel={t("subbar.action.cancel")}
					tone="danger"
					loading={busy}
					testId="project-delete-dialog"
					onConfirm={confirmDelete}
					onCancel={() => {
						if (!busy) setPendingDelete(null);
					}}
				/>
			) : null}
		</div>
	);
}
