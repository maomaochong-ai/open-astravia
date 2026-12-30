import type { AbilityFeatureItem, AbilityGalleryItem, AbilityStepItem, AbilityType } from "@shared/lib/api";
import { cn, Dialog, DialogContent, DialogDescription, DialogTitle } from "@astravia-org/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AbilityIcon } from "../AbilityIcon";
import { DETAIL_FLOW, DETAIL_ICON_TILE, DetailChapterTitle } from "./ability-detail-surface";

function padIndex(index: number): string {
	return String(index + 1).padStart(2, "0");
}

/** 能力目录：并列主张，不是先后顺序，所以不编号。 */
export function FeatureInspector({
	title,
	items,
	abilityType,
}: {
	title?: string;
	items: AbilityFeatureItem[];
	abilityType: AbilityType;
}): JSX.Element | null {
	if (items.length === 0) return null;
	return (
		<section className="flex flex-col gap-4">
			<DetailChapterTitle>{title}</DetailChapterTitle>
			<div className={DETAIL_FLOW} data-detail-layout="catalog">
				{items.map((item, index) => (
					<article key={`${item.title}-${index}`} className="flex min-w-0 gap-3">
						<AbilityIcon
							icon={item.icon}
							type={abilityType}
							className={cn("h-8 w-8 rounded-lg", DETAIL_ICON_TILE)}
							iconClassName="h-4 w-4"
						/>
						<div className="min-w-0 pt-0.5">
							<h3 className="text-[13px] font-medium text-foreground">{item.title}</h3>
							<p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">{item.description}</p>
						</div>
					</article>
				))}
			</div>
		</section>
	);
}

/** 步骤：从上到下排列，序号表达先后，不是能力清单。 */
export function StepWalkthrough({ title, items }: { title?: string; items: AbilityStepItem[] }): JSX.Element | null {
	if (items.length === 0) return null;
	return (
		<section className="flex flex-col gap-4">
			<DetailChapterTitle>{title}</DetailChapterTitle>
			<ol className="flex flex-col gap-5" data-detail-layout="sequence">
				{items.map((item, index) => (
					<li key={`${item.title}-${index}`} className="flex gap-3">
						<span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-foreground/[0.06] text-[12px] font-medium tabular-nums text-muted-foreground">
							{padIndex(index)}
						</span>
						<div className="min-w-0 pt-0.5">
							<h3 className="text-[13px] font-medium text-foreground">{item.title}</h3>
							{item.description ? (
								<p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">{item.description}</p>
							) : null}
						</div>
					</li>
				))}
			</ol>
		</section>
	);
}

export function ImageLightbox({
	src,
	alt,
	caption,
}: {
	src: string;
	alt?: string;
	caption?: string;
}): JSX.Element | null {
	const { t } = useTranslation("abilities");
	const [open, setOpen] = useState(false);
	const label = caption || alt || t("detail.story.previewImage");

	return (
		<>
			<button type="button" className="block w-full text-left" onClick={() => setOpen(true)}>
				<figure>
					<img src={src} alt={alt ?? ""} loading="lazy" decoding="async" className="h-auto w-full rounded-xl object-contain" />
					{caption ? <figcaption className="mt-2 text-[11px] text-muted-foreground">{caption}</figcaption> : null}
				</figure>
			</button>
			<Dialog open={open} onOpenChange={setOpen}>
				<DialogContent className="max-w-3xl p-3">
					<DialogTitle className="sr-only">{label}</DialogTitle>
					<DialogDescription className="sr-only">{t("detail.story.closePreview")}</DialogDescription>
					<img src={src} alt={alt ?? ""} className="h-auto max-h-[80vh] w-full object-contain" />
				</DialogContent>
			</Dialog>
		</>
	);
}

/** 画廊：每张图都在，点开只是放大，不藏内容。 */
export function GalleryTheater({ title, items }: { title?: string; items: AbilityGalleryItem[] }): JSX.Element | null {
	const { t } = useTranslation("abilities");
	const [open, setOpen] = useState<number | null>(null);
	if (items.length === 0) return null;
	const preview = open === null ? null : items[open];

	return (
		<section className="flex flex-col gap-4">
			<DetailChapterTitle>{title}</DetailChapterTitle>
			<div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-4">
				{items.map((item, index) => (
					<button
						key={`${item.src}-${index}`}
						type="button"
						className="min-w-0 text-left"
						onClick={() => setOpen(index)}
					>
						<figure>
							<img
								src={item.src}
								alt={item.alt ?? ""}
								loading="lazy"
								decoding="async"
								className={cn("h-auto w-full rounded-xl object-cover", items.length === 1 ? "aspect-[2/1]" : "aspect-video")}
							/>
							{item.caption ? (
								<figcaption className="mt-2 text-[11px] text-muted-foreground">{item.caption}</figcaption>
							) : null}
						</figure>
					</button>
				))}
			</div>
			<Dialog open={preview !== null} onOpenChange={(next) => !next && setOpen(null)}>
				<DialogContent className="max-w-3xl p-3">
					<DialogTitle className="sr-only">
						{preview?.caption || preview?.alt || t("detail.story.previewImage")}
					</DialogTitle>
					<DialogDescription className="sr-only">{t("detail.story.closePreview")}</DialogDescription>
					{preview ? (
						<img src={preview.src} alt={preview.alt ?? ""} className="h-auto max-h-[80vh] w-full object-contain" />
					) : null}
				</DialogContent>
			</Dialog>
		</section>
	);
}
