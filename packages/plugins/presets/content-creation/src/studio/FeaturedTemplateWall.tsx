import { useTranslation } from "@astravia-org/plugin-sdk";
import { useMemo, useState, type ReactNode } from "react";
import { RiArrowRightLine } from "../interactive/ig-icons";
import { FeaturedTemplateCard } from "./FeaturedTemplateCard";
import {
	FEATURED_CANVAS_CASES,
	FEATURED_CATEGORIES,
	type FeaturedCanvasCase,
	type FeaturedCategory,
} from "./featured-cases";
import { filterVisibleCategories, resolveTemplateMode } from "./template-helpers";

export interface FeaturedTemplateWallProps {
	variant?: "page" | "home";
	headerRight?: ReactNode;
	busy?: boolean;
	openingCaseId?: string | null;
	category?: FeaturedCategory;
	onCategoryChange?: (category: FeaturedCategory) => void;
	onOpenDetail: (item: FeaturedCanvasCase) => void;
	onUseTemplate: (item: FeaturedCanvasCase) => void;
	onViewAll?: () => void;
}

type ModeFilter = "all" | "canvas" | "agent-remix";

const HOME_VISIBLE_LIMIT = 18;
const CATEGORIES = FEATURED_CATEGORIES;

function rankTemplate(item: FeaturedCanvasCase): number {
	if (!item.coverImage) return 2000;
	return 1000;
}

export function FeaturedTemplateWall({
	variant = "page",
	headerRight,
	busy = false,
	openingCaseId = null,
	category: categoryProp,
	onCategoryChange,
	onOpenDetail,
	onUseTemplate,
	onViewAll,
}: FeaturedTemplateWallProps) {
	const { locale, t } = useTranslation();
	const zh = locale.toLowerCase().startsWith("zh");
	const [internalCategory, setInternalCategory] = useState<FeaturedCategory>("recommended");
	const category = categoryProp ?? internalCategory;
	const setCategory = (next: FeaturedCategory) => {
		setInternalCategory(next);
		onCategoryChange?.(next);
	};
	const [modeFilter, setModeFilter] = useState<ModeFilter>("all");

	const featuredItems = useMemo<FeaturedCanvasCase[]>(() => {
		return FEATURED_CANVAS_CASES.map((item) => ({ ...item, isOfficial: true })).sort(
			(left, right) => rankTemplate(left) - rankTemplate(right),
		);
	}, []);

	const categoryItems = useMemo(
		() =>
			category === "recommended"
				? featuredItems
				: featuredItems.filter((item) => item.category === category),
		[category, featuredItems],
	);

	const modeCounts = useMemo(() => {
		let canvas = 0;
		let remix = 0;
		for (const item of categoryItems) {
			const mode = resolveTemplateMode(item);
			if (mode === "agent-remix") remix += 1;
			else canvas += 1;
		}
		return { all: categoryItems.length, canvas, remix };
	}, [categoryItems]);

	const items = useMemo(() => {
		const filtered =
			variant !== "page" || modeFilter === "all"
				? categoryItems
				: categoryItems.filter((item) => {
						const mode = resolveTemplateMode(item);
						return modeFilter === "agent-remix" ? mode === "agent-remix" : mode !== "agent-remix";
					});
		const visible = [...filtered];
		const title = (item: FeaturedCanvasCase) => (zh ? item.titleZh : item.titleEn).trim().toLowerCase();
		// Only move a nearby alternative forward. Small catalogs can still show repeats.
		for (let i = 1; i < visible.length; i++) {
			const previous = visible[i - 1];
			const different = (item: FeaturedCanvasCase) =>
				(!previous.coverImage || previous.coverImage !== item.coverImage) && title(previous) !== title(item);
			if (!different(visible[i]!)) {
				const offset = visible.slice(i + 1, i + 4).findIndex(different);
				if (offset >= 0) visible.splice(i, 0, ...visible.splice(i + 1 + offset, 1));
			}
		}
		return visible;
	}, [categoryItems, modeFilter, variant, zh]);

	const displayedItems = variant === "home" ? items.slice(0, HOME_VISIBLE_LIMIT) : items;
	const remainingCount = items.length - displayedItems.length;

	const visibleCategories = useMemo(
		() => filterVisibleCategories(CATEGORIES, featuredItems, category),
		[featuredItems, category],
	);

	return (
		<section
			className={variant === "home" ? "otv-home-templates" : "otv-featured-section"}
			data-testid={variant === "home" ? "home-featured-wall" : "featured-wall"}
		>
			{variant === "page" ? (
				<div className="otv-featured-page-header">
					<div>
						<h1 className="otv-page-title">{t("studio.templates.featured.title")}</h1>
						<div className="otv-muted otv-featured-page-subtitle">
							{t("studio.templates.featured.subtitle")}
							{featuredItems.length > 0 &&
								` · ${t("studio.templates.featured.count", { count: featuredItems.length })}`}
						</div>
					</div>
					{headerRight}
				</div>
			) : (
				<div className="otv-featured-header">
					<h1>{t("studio.templates.featured.title")}</h1>
					<button type="button" className="otv-template-link" onClick={() => onViewAll?.()}>
						{t("studio.templates.featured.allTemplates")}
						<RiArrowRightLine size={13} aria-hidden />
					</button>
				</div>
			)}
			<div className="otv-featured-toolbar">
				<div className="otv-featured-tabs">
					{visibleCategories.map((tab) => (
						<button
							key={tab.id}
							type="button"
							className={`otv-featured-tab ${category === tab.id ? "active" : ""}`}
							aria-pressed={category === tab.id}
							data-testid={`featured-tab-${tab.id}`}
							onClick={() => {
								setCategory(tab.id as FeaturedCategory);
								setModeFilter("all");
							}}
						>
							{zh ? tab.zh : tab.en}
						</button>
					))}
				</div>

			{variant === "page" && modeCounts.canvas > 0 && modeCounts.remix > 0 && (
					<div className="otv-featured-mode-filters" role="group" aria-label={t("studio.templates.featured.filterLabel")}>
						{(
							[
								{ id: "all", label: t("studio.templates.featured.mode.all", { count: modeCounts.all }) },
								{ id: "canvas", label: t("studio.templates.featured.mode.canvas", { count: modeCounts.canvas }) },
								{ id: "agent-remix", label: t("studio.templates.featured.mode.remix", { count: modeCounts.remix }) },
							] as const
						).map((opt) => (
							<button
								key={opt.id}
								type="button"
								className={`otv-featured-mode-btn ${modeFilter === opt.id ? "active" : ""}`}
								aria-pressed={modeFilter === opt.id}
								data-testid={`featured-mode-${opt.id}`}
								onClick={() => setModeFilter(opt.id)}
							>
								{opt.label}
							</button>
						))}
					</div>
				)}
			</div>

			{displayedItems.length === 0 ? (
				<div className="otv-featured-empty" data-testid="featured-empty">
					{t("studio.templates.featured.empty")}
				</div>
			) : (
				<div className="otv-featured-grid" data-category={category}>
					{displayedItems.map((item) => {
						const title = zh ? item.titleZh : item.titleEn;
						const subtitle = zh ? item.subtitleZh : item.subtitleEn;
						const sample = item.sample;
						const mode = resolveTemplateMode(item);
						const metaLine =
							mode === "canvas"
								? `${t("studio.templates.featured.meta.canvas")} · ${t("studio.templates.featured.meta.nodes", { count: item.nodeCount })} · ${item.durationLabel || item.estCost}${subtitle ? ` · ${subtitle}` : ""}`
								: mode === "reference"
									? `${t("studio.templates.featured.meta.reference")} · ${t("studio.templates.featured.meta.nodes", { count: item.nodeCount })}${item.durationLabel ? ` · ${item.durationLabel}` : ""}${subtitle ? ` · ${subtitle}` : ""}`
									: `${t("studio.templates.featured.meta.remix")} · ${zh ? FEATURED_CATEGORIES.find((cat) => cat.id === item.category)?.zh ?? item.category : FEATURED_CATEGORIES.find((cat) => cat.id === item.category)?.en ?? item.category} · ${item.aspectRatio}${item.durationLabel || item.episodesLabel ? ` · ${item.durationLabel || item.episodesLabel}` : ""}`;

						return (
							<FeaturedTemplateCard
								key={item.id}
								cardTestId={`featured-case-${item.id}`}
								mode={mode}
								title={title}
								subtitle={subtitle}
								metaLine={metaLine}
								coverImage={item.coverImage}
								coverPosition={item.coverPosition}
								posterGradient={item.posterGradient}
								hasSample={Boolean(sample)}
								preview={{
									label: `${t("studio.templates.featured.preview")} ${title}`,
									testId: `home-poster-${item.id}`,
									showPlay: variant === "page" && Boolean(sample),
									onOpen: () => onOpenDetail(item),
								}}
								actionTestId={
									variant === "page" && item.serverTemplateId
										? `remix-template-${item.serverTemplateId}`
										: `featured-case-${item.id}-use`
								}
								actionLabel={`${t("studio.templates.featured.useAction")} ${title}`}
								disabled={busy}
								loading={openingCaseId === item.id}
								onUse={() => onUseTemplate(item)}
							/>
						);
					})}
				</div>
			)}

			{variant === "home" && remainingCount > 0 && (
				<div className="otv-featured-more">
					<button type="button" className="otv-template-link" onClick={() => onViewAll?.()}>
						{t("studio.templates.featured.viewAll", { count: items.length })}
						<RiArrowRightLine size={13} aria-hidden />
					</button>
				</div>
			)}
		</section>
	);
}
