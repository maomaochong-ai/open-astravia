import { useEffect, useMemo, useRef, useState } from "react";
import type { ContentCreationPluginRuntime } from "../plugin/runtime";
import { PluginPortal } from "../canvas/PluginPortal";
import { useDialogFocus } from "../canvas/use-dialog-focus";
import type { ReactNode } from "react";
import type { ContentImportedSkill, ImportedSkillFile } from "../skills/custom-skills";
import {
	STUDIO_SKILL_ENTRIES,
	STUDIO_SKILL_GROUPS,
	getSkillMarkdown,
	type StudioSkillEntry,
	type StudioSkillGroup,
} from "./skill-catalog";
import { SkillMarkdown } from "./skill-markdown";

interface SkillCardModel {
	readonly id: string;
	readonly name: string;
	readonly slashCommand: string;
	readonly category: Exclude<StudioSkillGroup, "all">;
	readonly titleZh: string;
	readonly titleEn: string;
	readonly summaryZh: string;
	readonly summaryEn: string;
	readonly tags: readonly string[];
	readonly applicableScenariosZh: readonly string[];
	readonly applicableScenariosEn: readonly string[];
	readonly requiredInputsZh: readonly string[];
	readonly requiredInputsEn: readonly string[];
	readonly expectedDeliverablesZh: readonly string[];
	readonly expectedDeliverablesEn: readonly string[];
	readonly coverUrl?: string;
	readonly markdown: string;
	readonly custom?: boolean;
}

export interface StudioSkillsViewProps {
	runtime: ContentCreationPluginRuntime;
	cwd: string | null;
	locale: string;
	onClose: () => void;
	translate: (key: string, params?: Record<string, string | number>) => string;
}

const CATEGORY_GROUPS: readonly Exclude<StudioSkillGroup, "all">[] = [
	"film",
	"short-drama",
	"comic",
	"commercial",
	"game-mv",
	"ops",
];

function catalogCard(entry: StudioSkillEntry): SkillCardModel {
	return {
		...entry,
		name: entry.id,
		markdown: getSkillMarkdown(entry.id),
	};
}

function importedCard(entry: ContentImportedSkill): SkillCardModel {
	const category = CATEGORY_GROUPS.includes(entry.category as Exclude<StudioSkillGroup, "all">)
		? (entry.category as Exclude<StudioSkillGroup, "all">)
		: "ops";
	return {
		id: entry.id,
		name: entry.name,
		slashCommand: `/${entry.name}`,
		category,
		titleZh: entry.title,
		titleEn: entry.title,
		summaryZh: entry.description,
		summaryEn: entry.description,
		tags: ["custom"],
		applicableScenariosZh: [],
		applicableScenariosEn: [],
		requiredInputsZh: [],
		requiredInputsEn: [],
		expectedDeliverablesZh: [],
		expectedDeliverablesEn: [],
		markdown: entry.markdown,
		custom: true,
	};
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
	const bytes = new Uint8Array(buffer);
	let binary = "";
	for (let index = 0; index < bytes.length; index += 0x8000) {
		binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
	}
	return btoa(binary);
}

async function readUploadedSkillFiles(files: FileList): Promise<ImportedSkillFile[]> {
	const binaryExtension = /\.(png|jpe?g|webp|gif|ico|pdf)$/i;
	const result: ImportedSkillFile[] = [];
	for (const file of Array.from(files)) {
		const relativePath =
			(file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
		if (binaryExtension.test(file.name)) {
			result.push({ path: relativePath, content: arrayBufferToBase64(await file.arrayBuffer()), encoding: "base64" });
		} else {
			result.push({ path: relativePath, content: await file.text(), encoding: "utf8" });
		}
	}
	return result;
}

export function StudioSkillsView({
	runtime,
	cwd,
	locale,
	onClose,
	translate: t,
}: StudioSkillsViewProps) {
	const zh = locale.toLowerCase().startsWith("zh");
	const [group, setGroup] = useState<StudioSkillGroup>("all");
	const [search, setSearch] = useState("");
	const [importedSkills, setImportedSkills] = useState<ContentImportedSkill[]>([]);
	const [failedCovers, setFailedCovers] = useState<Record<string, true>>({});
	const [detail, setDetail] = useState<SkillCardModel | null>(null);
	const [busy, setBusy] = useState(false);
	const [menuOpen, setMenuOpen] = useState(false);
	const [reloadKey, setReloadKey] = useState(0);
	const importInputRef = useRef<HTMLInputElement>(null);
	const menuRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		let active = true;
		void runtime
			.listImportedSkills?.()
			.catch(() => [] as ContentImportedSkill[])
			.then((list) => {
				if (active) setImportedSkills(list ?? []);
			});
		return () => {
			active = false;
		};
	}, [runtime, reloadKey]);

	useEffect(() => {
		if (!menuOpen) return;
		const close = (event: PointerEvent) => {
			if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
		};
		window.addEventListener("pointerdown", close);
		return () => window.removeEventListener("pointerdown", close);
	}, [menuOpen]);

	const cards = useMemo(
		() => [...STUDIO_SKILL_ENTRIES.map(catalogCard), ...importedSkills.map(importedCard)],
		[importedSkills],
	);
	const filtered = useMemo(() => {
		const query = search.trim().toLowerCase();
		return cards.filter((card) => {
			if (group !== "all" && card.category !== group) return false;
			if (!query) return true;
			return (
				card.titleZh.toLowerCase().includes(query) ||
				card.titleEn.toLowerCase().includes(query) ||
				card.summaryZh.toLowerCase().includes(query) ||
				card.summaryEn.toLowerCase().includes(query) ||
				card.slashCommand.toLowerCase().includes(query) ||
				card.id.toLowerCase().includes(query) ||
				card.tags.some((tag) => tag.toLowerCase().includes(query))
			);
		});
	}, [cards, group, search]);

	const useSkill = async (card: SkillCardModel) => {
		if (busy) return;
		setBusy(true);
		try {
			await runtime.useSkillInComposer(card.name, cwd);
			setDetail(null);
			onClose();
		} catch (error) {
			runtime.notifyError(t("studio.skills.useFailed"), error);
		} finally {
			setBusy(false);
		}
	};

	const importFolder = async (fileList: FileList | null) => {
		if (!fileList || fileList.length === 0 || busy) return;
		setBusy(true);
		try {
			const files = await readUploadedSkillFiles(fileList);
			const imported = await runtime.importSkillFiles(cwd, files, group === "all" ? "ops" : group);
			setImportedSkills((previous) => [imported, ...previous.filter((entry) => entry.name !== imported.name)]);
			const card = importedCard(imported);
			setGroup("all");
			setSearch("");
			setDetail(card);
			runtime.notify?.(t("studio.skills.imported", { name: imported.title }));
		} catch (error) {
			runtime.notifyError(t("studio.skills.importFailed"), error);
		} finally {
			setBusy(false);
		}
	};

	const removeCustomSkill = async (card: SkillCardModel) => {
		if (busy) return;
		setBusy(true);
		try {
			await runtime.removeImportedSkill?.(card.id);
			setImportedSkills((previous) => previous.filter((entry) => entry.id !== card.id));
			setDetail(null);
		} catch (error) {
			runtime.notifyError(t("studio.skills.deleteFailed"), error);
		} finally {
			setBusy(false);
		}
	};

	const groupLabel = (id: StudioSkillGroup) => {
		const key = id === "short-drama" ? "shortDrama" : id === "game-mv" ? "gameMv" : id;
		return t(`studio.skills.group.${key}`);
	};

	return (
		<div className="cc-skills-page" data-testid="skills-view">
			<header className="cc-skills-header">
				<h1 className="cc-skills-title">{t("studio.skills.title")}</h1>
				<div className="cc-skills-actions">
					<div className="cc-skills-search">
						<span className="icon-[lucide--search] block size-3.5" aria-hidden="true" />
						<input
							type="text"
							className="cc-skills-search-input"
							value={search}
							onChange={(event) => setSearch(event.target.value)}
							placeholder={t("studio.skills.search")}
							aria-label={t("studio.skills.search")}
							data-testid="skills-search-input"
						/>
						{search ? (
							<button
								type="button"
								className="cc-subbar-icon-btn"
								aria-label={t("studio.skills.clearSearch")}
								onClick={() => setSearch("")}
							>
								<span className="icon-[lucide--x] block size-3" aria-hidden="true" />
							</button>
						) : null}
					</div>
					<input
						ref={importInputRef}
						type="file"
						hidden
						multiple
						data-testid="skills-import-input"
						{...({ webkitdirectory: "" } as Record<string, string>)}
						onChange={(event) => {
							const files = event.currentTarget.files;
							event.currentTarget.value = "";
							void importFolder(files);
						}}
					/>
					<button
						type="button"
						className="cc-subbar-btn"
						disabled={busy || !cwd}
						title={t("studio.skills.importHint")}
						data-testid="skills-import-btn"
						onClick={() => importInputRef.current?.click()}
					>
						{t("studio.skills.import")}
					</button>
					<div className="cc-skills-more" ref={menuRef}>
						<button
							type="button"
							className="cc-subbar-icon-btn"
							aria-label={t("studio.skills.more")}
							aria-expanded={menuOpen}
							data-testid="skills-more-menu"
							onClick={() => setMenuOpen((open) => !open)}
						>
							<span className="icon-[lucide--ellipsis] block size-4" aria-hidden="true" />
						</button>
						{menuOpen ? (
							<div className="cc-popover cc-skills-menu" role="menu">
								<button
									type="button"
									role="menuitem"
									className="cc-subbar-menu-item"
									onClick={() => {
										setGroup("all");
										setSearch("");
										setMenuOpen(false);
									}}
								>
									{t("studio.skills.clearFilters")}
								</button>
								<button
									type="button"
									role="menuitem"
									className="cc-subbar-menu-item"
									onClick={() => {
										setFailedCovers({});
										setReloadKey((key) => key + 1);
										setMenuOpen(false);
									}}
								>
									{t("studio.skills.refresh")}
								</button>
							</div>
						) : null}
					</div>
				</div>
			</header>

			<div className="cc-skills-tabs" role="group" aria-label={t("studio.skills.categories")}>
				{STUDIO_SKILL_GROUPS.map((item) => (
					<button
						key={item.id}
						type="button"
						className="cc-skills-pill-btn"
						data-testid={`skills-cat-${item.id}`}
						data-active={group === item.id ? "true" : undefined}
						aria-pressed={group === item.id}
						onClick={() => setGroup(item.id)}
					>
						{groupLabel(item.id)}
					</button>
				))}
			</div>

			{filtered.length === 0 ? (
				<div className="cc-skills-empty">
					<span>{t("studio.skills.empty")}</span>
					{group !== "all" || search ? (
						<button
							type="button"
							className="cc-subbar-btn"
							onClick={() => {
								setGroup("all");
								setSearch("");
							}}
						>
							{t("studio.skills.showAll")}
						</button>
					) : null}
				</div>
			) : (
				<section className="cc-skills-grid" data-testid="skills-grid">
					{filtered.map((card) => {
						const title = zh ? card.titleZh : card.titleEn;
						const summary = (zh ? card.summaryZh : card.summaryEn).trim().replace(/[。；;]+$/, "");
						const showCover = Boolean(card.coverUrl && !failedCovers[card.id]);
						return (
							<article
								key={card.id}
								className="cc-skills-card"
								data-testid={`skill-card-${card.id}`}
								data-skill-id={card.id}
							>
								<div className="cc-skills-cover" data-testid={`skill-cover-${card.id}`}>
									{showCover && card.coverUrl ? (
										<img
											src={card.coverUrl}
											alt={title}
											className="cc-skills-cover-img"
											loading="lazy"
											decoding="async"
											onError={() => setFailedCovers((previous) => ({ ...previous, [card.id]: true }))}
										/>
									) : (
										<div className="cc-skills-cover-fallback">{title}</div>
									)}
									<button
										type="button"
										className="cc-skills-cover-hit"
										aria-label={title}
										data-testid={`skill-detail-btn-${card.id}`}
										onClick={() => setDetail(card)}
									/>
									<button
										type="button"
										className="cc-skills-cover-cta"
										aria-label={`${t("studio.skills.use")} ${title}`}
										data-testid={`skill-use-btn-${card.id}`}
										onClick={(event) => {
											event.stopPropagation();
											void useSkill(card);
										}}
									>
										<span className="cc-skills-cta-pill">{t("studio.skills.use")}</span>
									</button>
								</div>
								<div className="cc-skills-copy">
									<div className="cc-skills-copy-head">
										<h2 className="cc-skills-card-title" title={title}>
											<button
												type="button"
												className="cc-skills-title-btn"
												onClick={() => setDetail(card)}
											>
												{title}
											</button>
										</h2>
										{card.custom ? (
											<span className="cc-skills-state-quiet">{t("studio.skills.custom")}</span>
										) : (
											<span className="cc-skills-slash-quiet">{card.slashCommand}</span>
										)}
									</div>
									<p className="cc-skills-card-desc" title={summary}>
										{summary}
									</p>
								</div>
							</article>
						);
					})}
				</section>
			)}

			{detail ? (
				<PluginPortal>
				<div
					className="cc-modal-backdrop"
					role="presentation"
					onClick={() => setDetail(null)}
				>
					<SkillDetailPanel label={zh ? detail.titleZh : detail.titleEn}>
						<div className="cc-skills-dialog-header">
							<span className="cc-skills-dialog-header-title">{zh ? detail.titleZh : detail.titleEn}</span>
							<button
								type="button"
								className="cc-subbar-icon-btn"
								aria-label={t("studio.skills.close")}
								onClick={() => setDetail(null)}
							>
								<span className="icon-[lucide--x] block size-4" aria-hidden="true" />
							</button>
						</div>
						<div className="cc-skills-dialog-body">
							<div className="cc-skills-detail-main">
								<div className="cc-skills-detail-cover">
									{detail.coverUrl && !failedCovers[detail.id] ? (
										<img src={detail.coverUrl} alt={zh ? detail.titleZh : detail.titleEn} className="cc-skills-cover-img" />
									) : (
										<div className="cc-skills-cover-fallback">{zh ? detail.titleZh : detail.titleEn}</div>
									)}
								</div>
								<div className="cc-skills-guide">
									<p className="cc-skills-detail-summary">{zh ? detail.summaryZh : detail.summaryEn}</p>
									{(zh ? detail.applicableScenariosZh : detail.applicableScenariosEn).length > 0 ? (
										<section className="cc-skills-guide-section">
											<h3 className="cc-skills-guide-heading">{t("studio.skills.detailScenarios")}</h3>
											<ul className="cc-skills-guide-list">
												{(zh ? detail.applicableScenariosZh : detail.applicableScenariosEn).map((item) => (
													<li key={item}>{item}</li>
												))}
											</ul>
										</section>
									) : null}
									<div className="cc-skills-detail-columns">
										{(zh ? detail.requiredInputsZh : detail.requiredInputsEn).length > 0 ? (
											<section className="cc-skills-guide-section">
												<h3 className="cc-skills-guide-heading">{t("studio.skills.detailInputs")}</h3>
												<ul className="cc-skills-guide-list">
													{(zh ? detail.requiredInputsZh : detail.requiredInputsEn).map((item) => (
														<li key={item}>{item}</li>
													))}
												</ul>
											</section>
										) : null}
										{(zh ? detail.expectedDeliverablesZh : detail.expectedDeliverablesEn).length > 0 ? (
											<section className="cc-skills-guide-section">
												<h3 className="cc-skills-guide-heading">{t("studio.skills.detailDeliverables")}</h3>
												<ul className="cc-skills-guide-list">
													{(zh ? detail.expectedDeliverablesZh : detail.expectedDeliverablesEn).map((item) => (
														<li key={item}>{item}</li>
													))}
												</ul>
											</section>
										) : null}
									</div>
									{detail.tags.length > 0 ? (
										<div className="cc-skills-tags">
											{detail.tags.map((tag) => (
												<span key={tag} className="cc-skills-tag">{tag}</span>
											))}
										</div>
									) : null}
								</div>
							</div>
							<aside className="cc-skills-detail-side">
								<code className="cc-skills-slash">{detail.slashCommand}</code>
								<button
									type="button"
									className="cc-subbar-btn cc-subbar-export-btn"
									disabled={busy || !cwd}
									data-testid="skill-detail-use-btn"
									onClick={() => void useSkill(detail)}
								>
									{t("studio.skills.use")}
								</button>
								{detail.custom ? (
									<button
										type="button"
										className="cc-subbar-btn"
										disabled={busy}
										onClick={() => void removeCustomSkill(detail)}
									>
										{t("studio.skills.deleteCustom")}
									</button>
								) : null}
								{detail.markdown ? (
									<section className="cc-skills-guide-section">
										<h3 className="cc-skills-guide-heading">{t("studio.skills.detailGuide")}</h3>
										<SkillMarkdown source={detail.markdown} />
									</section>
								) : null}
							</aside>
						</div>
					</SkillDetailPanel>
				</div>
				</PluginPortal>
			) : null}
		</div>
	);
}

function SkillDetailPanel({ label, children }: { label: string; children: ReactNode }) {
	const dialogRef = useDialogFocus<HTMLDivElement>();
	return (
		<div
			ref={dialogRef}
			role="dialog"
			aria-modal="true"
			aria-label={label}
			className="cc-skills-dialog"
			data-testid="skill-detail-modal"
			onClick={(event) => event.stopPropagation()}
		>
			{children}
		</div>
	);
}
