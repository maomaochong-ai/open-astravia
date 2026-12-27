import { useTranslation } from "@astravia-org/plugin-sdk";
import { ConfirmDialog } from "../canvas/ConfirmDialog";
import { TemplateDetailModal } from "./TemplateDetailModal";
import { FeaturedTemplateWall } from "./FeaturedTemplateWall";
import { FEATURED_CANVAS_CASES, FEATURED_CATEGORIES, type FeaturedCanvasCase, type FeaturedCategory } from "./featured-cases";
import { prepareFeaturedTemplateCommands, resolveStudioSampleId } from "./featured-template-apply";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { InteractiveStoryWorkbench } from "../interactive/InteractiveStoryWorkbench";
import {
	RiArrowLeftLine,
	RiClapperboardLine,
	RiFolderLine,
	RiGamepad2Line,
	RiHomeLine,
	RiImagesLine,
	RiLayoutTemplateLine,
	RiSparklingLine,
} from "../interactive/ig-icons";
import type { ContentCreationPluginRuntime } from "../plugin/runtime";
import { RemakeStudioPage } from "./RemakeStudioPage";
import { StudioAssetsView } from "./StudioAssetsView";
import { StudioProjectsView } from "./StudioProjectsView";
import { StudioSkillsView } from "./StudioSkillsView";
import { STUDIO_SAMPLES } from "./sample-workflows";
import type { ContentCustomTemplateSummary } from "../templates/custom-templates";

export type StudioPage = "remake" | "interactive" | "projects" | "assets" | "templates" | "skills";

export function ContentStudioHub({
	runtime,
	cwd,
	initialPage = "remake",
	onClose,
	onOpenRemakeEditor,
	restoreInteractiveLast = false,
}: {
	runtime: ContentCreationPluginRuntime;
	cwd: string | null;
	initialPage?: StudioPage;
	onClose: () => void;
	onOpenRemakeEditor: () => void;
	restoreInteractiveLast?: boolean;
}) {
	const { t, locale } = useTranslation();
	const [page, setPage] = useState<StudioPage>(initialPage);
	useEffect(() => {
		setPage(initialPage);
	}, [initialPage]);
	const [customTemplates, setCustomTemplates] = useState<ContentCustomTemplateSummary[]>([]);
	const [templateName, setTemplateName] = useState("");
	const [templateMessage, setTemplateMessage] = useState<string | null>(null);
	const [detailItem, setDetailItem] = useState<FeaturedCanvasCase | null>(null);
	const [templateCategory, setTemplateCategory] = useState<FeaturedCategory>("recommended");
	const [templateBusy, setTemplateBusy] = useState(false);
	const [pendingDeleteTemplate, setPendingDeleteTemplate] = useState<ContentCustomTemplateSummary | null>(null);
	const templateImportRef = useRef<HTMLInputElement>(null);
	const [customTemplateBusy, setCustomTemplateBusy] = useState(false);

	const refreshCustomTemplates = () => {
		if (!runtime.customTemplates) {
			setCustomTemplates([]);
			return;
		}
		void runtime.customTemplates.list().then(setCustomTemplates).catch(() => setCustomTemplates([]));
	};

	useEffect(() => {
		if (page === "templates") refreshCustomTemplates();
	}, [page, runtime]);

	const importCustomTemplateFile = async (file: File) => {
		if (customTemplateBusy) return;
		setCustomTemplateBusy(true);
		setTemplateMessage(null);
		try {
			const payload: unknown = JSON.parse(await readTextFile(file));
			const imported = await runtime.importCustomTemplate(payload, file.name);
			setTemplateMessage(t("studio.templates.custom.imported", { name: imported.name }));
			refreshCustomTemplates();
		} catch (error) {
			setTemplateMessage(t("studio.templates.custom.invalidFile"));
			runtime.notifyError(t("studio.templates.custom.importFailed"), error);
		} finally {
			setCustomTemplateBusy(false);
		}
	};

	const createNamedCanvas = async (baseName: string): Promise<string | undefined> => {
		if (!cwd || typeof runtime.workspace.createCanvas !== "function") return undefined;
		const existing = runtime.workspace.listCanvases
			? await runtime.workspace.listCanvases(cwd).catch(() => null)
			: null;
		const names = new Set((existing?.canvases ?? []).map((canvas) => canvas.name.trim()));
		let canvasName = baseName;
		let suffix = 2;
		while (names.has(canvasName)) {
			canvasName = `${baseName} ${suffix}`;
			suffix += 1;
		}
		const created = await runtime.workspace.createCanvas(cwd, canvasName);
		return created?.canvas.id;
	};
	const applyCustomTemplateById = (template: ContentCustomTemplateSummary) => {
		if (!cwd || customTemplateBusy) return;
		setCustomTemplateBusy(true);
		setTemplateMessage(null);
		void (async () => {
			const previousState = runtime.workspace.listCanvases
				? await runtime.workspace.listCanvases(cwd).catch(() => null)
				: null;
			let createdCanvasId: string | undefined;
			try {
				const baseName = template.name.trim().slice(0, 32) || t("studio.templates.custom.title");
				createdCanvasId = await createNamedCanvas(baseName);
				if (!createdCanvasId) throw new Error(t("canvas.tabs.createFailed"));
				if (typeof runtime.workspace.switchCanvas === "function") {
					await runtime.workspace.switchCanvas(cwd, createdCanvasId);
				}
				await runtime.applyCustomTemplate(cwd, template.id);
				if (createdCanvasId && typeof runtime.workspace.switchCanvas === "function") {
					await runtime.workspace.switchCanvas(cwd, createdCanvasId).catch(() => undefined);
				}
				setTemplateMessage(t("studio.templates.custom.applied", { name: template.name }));
				onClose();
			} catch (error) {
				if (createdCanvasId) {
					if (previousState?.activeCanvasId && typeof runtime.workspace.switchCanvas === "function") {
						await runtime.workspace.switchCanvas(cwd, previousState.activeCanvasId).catch(() => undefined);
					}
					if (typeof runtime.workspace.deleteCanvas === "function") {
						await runtime.workspace.deleteCanvas(cwd, createdCanvasId).catch(() => undefined);
					}
				}
				setTemplateMessage(error instanceof Error ? error.message : String(error));
				runtime.notifyError(t("studio.templates.custom.applyFailed"), error);
			} finally {
				setCustomTemplateBusy(false);
			}
		})();
	};

	const exportCustomTemplateById = (template: ContentCustomTemplateSummary) => {
		if (customTemplateBusy) return;
		setCustomTemplateBusy(true);
		void runtime
			.exportCustomTemplateFile(template.id)
			.then((saved) => {
				if (saved) setTemplateMessage(t("studio.templates.custom.exported"));
			})
			.catch((error: unknown) => runtime.notifyError(t("studio.templates.custom.exportFailed"), error))
			.finally(() => setCustomTemplateBusy(false));
	};

	const navItems: readonly { id: StudioPage | "canvas"; labelKey: string; icon: ReactNode }[] = [
		{ id: "canvas", labelKey: "studio.nav.canvas", icon: <RiHomeLine size={15} /> },
		{ id: "remake", labelKey: "studio.nav.remake", icon: <RiClapperboardLine size={15} /> },
		{ id: "interactive", labelKey: "studio.nav.interactive", icon: <RiGamepad2Line size={15} /> },
		{ id: "projects", labelKey: "studio.nav.projects", icon: <RiFolderLine size={15} /> },
		{ id: "assets", labelKey: "studio.nav.assets", icon: <RiImagesLine size={15} /> },
		{ id: "templates", labelKey: "studio.nav.templates", icon: <RiLayoutTemplateLine size={15} /> },
		{ id: "skills", labelKey: "studio.nav.skills", icon: <RiSparklingLine size={15} /> },
	];
	const handleUseTemplate = async (item: FeaturedCanvasCase) => {
		if (templateBusy) return;
		setDetailItem(null);
		const hasGraph = Boolean(item.nodes?.length || item.buildGraph || item.loadGraph);
		if (hasGraph && cwd) {
			setTemplateBusy(true);
			try {
				// Applying a template opens its own canvas tab and writes only to that tab,
				// so the template never overwrites the graph the user is currently working on.
				const title = (locale.toLowerCase().startsWith("zh") ? item.titleZh : item.titleEn) || item.titleZh;
				const baseName = title.trim().slice(0, 32) || t("studio.templates.featured.title");
				const previousState = runtime.workspace.listCanvases
					? await runtime.workspace.listCanvases(cwd).catch(() => null)
					: null;
				const createdCanvasId = await createNamedCanvas(baseName);
				if (!createdCanvasId) throw new Error(t("canvas.tabs.createFailed"));
				try {
					if (typeof runtime.workspace.switchCanvas === "function") {
						await runtime.workspace.switchCanvas(cwd, createdCanvasId);
					}
					const targetProject = await runtime.workspace.load(cwd);
					const { commands, nodeCount, mediaImportFailed } = await prepareFeaturedTemplateCommands(
						targetProject,
						item,
						runtime,
						cwd,
					);
					await runtime.workspace.dispatch(cwd, commands);
					if (typeof runtime.workspace.switchCanvas === "function") {
						await runtime.workspace.switchCanvas(cwd, createdCanvasId).catch(() => undefined);
					}
					runtime.notify(t("studio.templates.appliedNodes", { count: nodeCount }));
					if (mediaImportFailed) {
						runtime.notify(t("studio.templates.mediaImportFailed"));
					}
					onClose();
				} catch (applyError) {
					if (previousState?.activeCanvasId && typeof runtime.workspace.switchCanvas === "function") {
						await runtime.workspace.switchCanvas(cwd, previousState.activeCanvasId).catch(() => undefined);
					}
					if (typeof runtime.workspace.deleteCanvas === "function") {
						await runtime.workspace.deleteCanvas(cwd, createdCanvasId).catch(() => undefined);
					}
					throw applyError;
				}
				return;
			} catch (error) {
				runtime.notifyError(t("studio.templates.applyFailed"), error);
				return;
			} finally {
				setTemplateBusy(false);
			}
		}
		if (resolveStudioSampleId(item.remakeSampleId, STUDIO_SAMPLES)) {
			setPage("remake");
			return;
		}
		runtime.notify(t("studio.templates.applyUnsupported"));
	};

	return (
		<div className="absolute inset-0 z-50 flex min-h-0 cc-studio-hub">
			<aside className="cc-sidebar">
				<div className="cc-sidebar-head">
					<RiClapperboardLine size={16} className="cc-sidebar-head-icon" />
					<span>{t("plugin.name")}</span>
				</div>
				<nav className="cc-sidebar-scroll">
					{navItems.map((item) => {
						const selected = item.id !== "canvas" && page === item.id;
						return (
							<button
								key={item.id}
								type="button"
								aria-current={selected ? "page" : undefined}
								className={`cc-nav-item${selected ? " active" : ""}`}
								onClick={() => {
									if (item.id === "canvas") onClose();
									else setPage(item.id);
								}}
							>
								{item.icon}
								<span>{t(item.labelKey)}</span>
							</button>
						);
					})}
				</nav>
				<div className="cc-sidebar-foot">
					<button type="button" className="cc-sidebar-back" onClick={onClose}>
						<RiArrowLeftLine size={14} />
						{t("studio.nav.backToCanvas")}
					</button>
				</div>
			</aside>

			<div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
			{page === "remake" ? (
				<div className="min-h-0 flex-1 overflow-y-auto">
					<RemakeStudioPage
						runtime={runtime}
						cwd={cwd}
						onOpenCanvas={onClose}
						onOpenRemakeEditor={onOpenRemakeEditor}
					/>
				</div>
			) : null}
				{page === "interactive" ? (
					<div className="flex min-h-0 flex-1 flex-col overflow-hidden" data-testid="interactive-page">
						<InteractiveStoryWorkbench
							runtime={runtime}
							cwd={cwd}
							onBackToCanvas={onClose}
							restoreLast={restoreInteractiveLast}
						/>
					</div>
				) : null}
				{page === "projects" ? (
					<div className="min-h-0 flex-1 overflow-y-auto p-6">
						<div className="cc-home-container">
							<StudioProjectsView
								runtime={runtime}
								cwd={cwd}
								locale={locale}
								onClose={onClose}
								onOpenRemake={() => setPage("remake")}
								translate={(key, params) => t(key, params)}
							/>
						</div>
					</div>
				) : null}
				{page === "assets" ? (
					<div className="min-h-0 flex-1 overflow-y-auto p-6">
						<div className="cc-home-container">
							<StudioAssetsView
								runtime={runtime}
								cwd={cwd}
								locale={locale}
								onClose={onClose}
								translate={(key, params) => t(key, params)}
							/>
						</div>
					</div>
				) : null}
				{page === "templates" ? (
					<div className="min-h-0 flex-1 overflow-y-auto p-6">
						<div className="cc-home-container">
							<FeaturedTemplateWall
								variant="page"
								busy={templateBusy}
								category={templateCategory}
								onCategoryChange={setTemplateCategory}
								onOpenDetail={setDetailItem}
								onUseTemplate={(item) => void handleUseTemplate(item)}
							/>
							<section className="cc-featured-section my-templates-panel mb-6 mt-6" data-testid="my-templates">
								<div className="my-templates-head">
									<div>
										<h2 className="m-0 text-sm font-semibold">{t("studio.templates.custom.title")}</h2>
										<p className="mt-1 mb-0 text-[11px] text-muted-foreground">{t("studio.templates.custom.hint")}</p>
									</div>
									<div className="my-templates-actions">
										<input
											className="cc-input my-templates-name"
											placeholder={t("studio.templates.custom.placeholder")}
											aria-label={t("studio.templates.custom.placeholder")}
											value={templateName}
											disabled={customTemplateBusy}
											onChange={(event) => setTemplateName(event.target.value)}
										/>
										<div className="my-templates-action-row">
										<button
											type="button"
											disabled={!cwd || !templateName.trim() || customTemplateBusy}
											className="my-templates-action my-templates-action-primary"
											onClick={() => {
												if (!cwd) return;
												setCustomTemplateBusy(true);
												setTemplateMessage(null);
												void runtime
													.saveCustomTemplate(cwd, templateName)
													.then(() => {
														setTemplateName("");
														setTemplateMessage(t("studio.templates.custom.saved"));
														refreshCustomTemplates();
													})
													.catch((error: unknown) => {
														setTemplateMessage(error instanceof Error ? error.message : String(error));
														runtime.notifyError(t("studio.templates.custom.saveFailed"), error);
													})
													.finally(() => setCustomTemplateBusy(false));
											}}
										>
											{t("studio.templates.custom.save")}
										</button>
										<input
											ref={templateImportRef}
											type="file"
											hidden
											accept=".json,application/json"
											data-testid="template-import-input"
											onChange={(event) => {
												const file = event.currentTarget.files?.[0];
												event.currentTarget.value = "";
												if (file) void importCustomTemplateFile(file);
											}}
										/>
										<button
											type="button"
											className="my-templates-action"
											disabled={customTemplateBusy}
											data-testid="template-import-btn"
											onClick={() => templateImportRef.current?.click()}
										>
											<span className="icon-[lucide--upload] block size-3.5" aria-hidden="true" />
											{t("studio.templates.custom.import")}
										</button>
										</div>
									</div>
								</div>
								{templateMessage ? <p className="mt-2 mb-0 text-[11px] text-muted-foreground">{templateMessage}</p> : null}
								{customTemplates.length === 0 ? (
									<p className="cc-drawer-empty">{t("studio.templates.custom.empty")}</p>
								) : (
									<ul className="my-templates-list">
										{customTemplates.map((template) => (
											<li key={template.id} className="cc-card cc-project-card my-template-card" data-testid={`custom-template-${template.id}`}>
												<button
													type="button"
													className="my-template-open"
													disabled={!cwd || customTemplateBusy}
													title={t("studio.templates.custom.open")}
													onClick={() => applyCustomTemplateById(template)}
												>
													<span className="my-template-icon" aria-hidden="true">
														<span className="icon-[lucide--layout-template] block size-4" />
													</span>
													<span className="min-w-0 flex-1 text-left">
														<strong className="block truncate text-xs">{template.name}</strong>
														<span className="mt-0.5 block text-[10px] text-muted-foreground">
															{t("studio.templates.custom.meta", { nodes: template.nodeCount, edges: template.edgeCount })}
															{template.aspectRatio ? ` · ${template.aspectRatio}` : ""}
														</span>
													</span>
												</button>
												<div className="cc-project-actions">
													<button
														type="button"
														className="cc-subbar-icon-btn"
														aria-label={`${t("studio.templates.custom.export")} ${template.name}`}
														title={t("studio.templates.custom.export")}
														disabled={customTemplateBusy}
														onClick={() => exportCustomTemplateById(template)}
													>
														<span className="icon-[lucide--download] block size-3.5" aria-hidden="true" />
													</button>
													<button
														type="button"
														className="cc-subbar-icon-btn"
														aria-label={`${t("studio.templates.custom.delete")} ${template.name}`}
														title={t("studio.templates.custom.delete")}
														disabled={customTemplateBusy}
														onClick={() => setPendingDeleteTemplate(template)}
													>
														<span className="icon-[lucide--trash-2] block size-3.5" aria-hidden="true" />
													</button>
												</div>
											</li>
										))}
									</ul>
								)}
							</section>
						</div>
					</div>
				) : null}
				{page === "skills" ? (
					<div className="min-h-0 flex-1 overflow-y-auto p-6">
						<StudioSkillsView
							runtime={runtime}
							cwd={cwd}
							locale={locale}
							onClose={onClose}
							translate={(key, params) => t(key, params)}
						/>
					</div>
				) : null}
			</div>
			{pendingDeleteTemplate ? (
				<ConfirmDialog
					title={t("studio.templates.custom.delete")}
					message={t("studio.templates.custom.deleteConfirm", { name: pendingDeleteTemplate.name })}
					confirmLabel={t("studio.templates.custom.delete")}
					tone="danger"
					onConfirm={() => {
						const target = pendingDeleteTemplate;
						setPendingDeleteTemplate(null);
						void runtime.customTemplates.remove(target.id).then(refreshCustomTemplates);
					}}
					onCancel={() => setPendingDeleteTemplate(null)}
				/>
			) : null}
			{detailItem ? (
				<TemplateDetailModal
					item={detailItem}
					allItems={FEATURED_CANVAS_CASES}
					categories={FEATURED_CATEGORIES}
					locale={locale}
					busy={templateBusy}
					onClose={() => setDetailItem(null)}
					onSelect={setDetailItem}
					onSelectCategory={(category) => {
						setTemplateCategory(category);
						setDetailItem(null);
					}}
					onUse={(item) => void handleUseTemplate(item)}
					toast={(message) => runtime.notify(message)}
				/>
			) : null}
		</div>
	);
}

async function readTextFile(file: File): Promise<string> {
	if (typeof file.text === "function") return await file.text();
	return await new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
		reader.onerror = () => reject(reader.error ?? new Error("file read failed"));
		reader.readAsText(file);
	});
}
