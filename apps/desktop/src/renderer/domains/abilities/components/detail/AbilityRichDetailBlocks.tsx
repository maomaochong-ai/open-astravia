import type { AbilityComparisonColumn, AbilityDetailBlock } from "@shared/lib/api";
import { cn } from "@astravia-org/ui";
import type { ReactNode } from "react";
import { GalleryTheater } from "./ability-detail-interactive";
import { DETAIL_FILL, DetailChapterTitle } from "./ability-detail-surface";

const LOGO_BASENAME = /^(icon|logo)\.(png|jpe?g|webp|gif|svg)$/i;

function resourceBasename(value: string): string {
	const normalized = value.trim().replace(/\\/g, "/");
	try {
		const path = new URL(normalized, "https://astravia.local/").pathname;
		return (path.split("/").pop() ?? normalized).split("?")[0]?.toLowerCase() ?? "";
	} catch {
		return (normalized.split("/").pop() ?? normalized).split("?")[0]?.toLowerCase() ?? "";
	}
}

/** 封面只接受场景静帧；插件 Logo / 与页头同一张图都不画。 */
export function shouldShowHeroStill(image: string | undefined, abilityIcon?: string): boolean {
	if (!image?.trim()) return false;
	const imageName = resourceBasename(image);
	if (!imageName || LOGO_BASENAME.test(imageName)) return false;
	if (!abilityIcon?.trim()) return true;
	return image !== abilityIcon && imageName !== resourceBasename(abilityIcon);
}

/** 封面承诺：一块平铺底色，整页只有这里用大标题。 */
export function AbilityDetailHero({
	block,
	abilityIcon,
}: {
	block: Extract<AbilityDetailBlock, { type: "hero" }>;
	abilityIcon?: string;
}): JSX.Element {
	const showStill = shouldShowHeroStill(block.image, abilityIcon);
	const still = showStill && block.image ? (
		<img
			src={block.image}
			alt={block.image_alt ?? ""}
			loading="lazy"
			decoding="async"
			className="max-h-44 w-auto max-w-full rounded-lg object-contain"
		/>
	) : null;
	const split = block.layout === "split" && still !== null;

	return (
		<section aria-label={block.title} className={cn("p-6", DETAIL_FILL)} data-detail-layout="cover">
			<div className={cn(split && "grid items-center gap-8 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]")}>
				<div className="min-w-0 max-w-2xl">
					{block.eyebrow ? <p className="text-[12px] font-medium text-primary">{block.eyebrow}</p> : null}
					<h2 className={cn("text-[20px] font-semibold leading-snug tracking-tight text-foreground", block.eyebrow && "mt-1.5")}>
						{block.title}
					</h2>
					{block.description ? (
						<p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">{block.description}</p>
					) : null}
					{block.badges?.length ? (
						<ul className="mt-4 flex flex-wrap gap-x-5 gap-y-1.5 text-[12px] text-foreground/80">
							{block.badges.map((badge, index) => (
								<li key={`${badge}-${index}`} className="flex items-center gap-1.5">
									<span className="icon-[solar--check-circle-linear] h-3.5 w-3.5 text-primary" aria-hidden />
									<span>{badge}</span>
								</li>
							))}
						</ul>
					) : null}
				</div>
				{still ? <div className={cn(split ? "justify-self-end" : "mt-6")}>{still}</div> : null}
			</div>
		</section>
	);
}

function DetailSection({ title, children }: { title?: string; children: ReactNode }): JSX.Element {
	return (
		<section className="flex flex-col gap-4">
			<DetailChapterTitle>{title}</DetailChapterTitle>
			{children}
		</section>
	);
}

export function AbilityDetailGallery({ block }: { block: Extract<AbilityDetailBlock, { type: "gallery" }> }): JSX.Element {
	return <GalleryTheater title={block.title} items={block.items} />;
}

/** 度量行：大字是值，下面是标签与说明，靠列间距分开。 */
export function AbilityDetailStats({ block }: { block: Extract<AbilityDetailBlock, { type: "stats" }> }): JSX.Element | null {
	if (block.items.length === 0) return null;
	return (
		<DetailSection title={block.title}>
			<div className="flex flex-wrap gap-x-8 gap-y-6" data-detail-layout="claims">
				{block.items.map((item, index) => (
					<article key={`${item.label}-${index}`} className="min-w-0 flex-1 basis-[10rem]">
						<p className="text-[20px] font-semibold leading-tight tracking-tight text-foreground tabular-nums">{item.value}</p>
						<p className="mt-1.5 text-[13px] font-medium text-foreground">{item.label}</p>
						{item.description ? (
							<p className="mt-0.5 text-[12px] leading-relaxed text-muted-foreground">{item.description}</p>
						) : null}
					</article>
				))}
			</div>
		</DetailSection>
	);
}

function ComparisonPane({
	column,
	side,
	tone,
}: {
	column: AbilityComparisonColumn;
	side: "left" | "right";
	tone: "neutral" | "accent";
}): JSX.Element {
	const accent = tone === "accent";
	return (
		<div
			className={cn("min-w-0 p-5", DETAIL_FILL, accent && "bg-primary/10")}
			data-contrast-pane={side}
			data-contrast-tone={tone}
		>
			<h3 className={cn("text-[13px] font-semibold", accent ? "text-foreground" : "text-muted-foreground")}>
				{column.title}
			</h3>
			<ul className="mt-3.5 flex flex-col gap-3">
				{column.items.map((item, index) => (
					<li key={`${item}-${index}`} className="flex items-start gap-2.5">
						<span
							className={cn(
								"mt-0.5 h-4 w-4 shrink-0",
								accent
									? "icon-[solar--check-circle-linear] text-primary"
									: "icon-[solar--minus-circle-linear] text-muted-foreground/50",
							)}
							aria-hidden
						/>
						<span
							className={cn("min-w-0 text-[13px] leading-relaxed", accent ? "text-foreground" : "text-muted-foreground")}
						>
							{item}
						</span>
					</li>
				))}
			</ul>
		</div>
	);
}

/** 对照：两块等宽等高的底色，强调的一侧用主色；各列独立成列表，不按行 zip。 */
export function AbilityDetailComparison({ block }: { block: Extract<AbilityDetailBlock, { type: "comparison" }> }): JSX.Element {
	return (
		<DetailSection title={block.title}>
			<div className="grid grid-cols-1 gap-3 sm:grid-cols-2" data-detail-layout="contrast">
				<ComparisonPane column={block.left} side="left" tone={block.left.tone ?? "neutral"} />
				<ComparisonPane column={block.right} side="right" tone={block.right.tone ?? "accent"} />
			</div>
		</DetailSection>
	);
}
