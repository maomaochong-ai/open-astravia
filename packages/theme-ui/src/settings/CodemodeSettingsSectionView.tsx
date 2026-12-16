import type { JSX } from "react";
import { SELECT_TRIGGER_CLASS } from "@astravia-org/ui";
import { cn } from "@astravia-org/ui/utils";
import { Dialog } from "radix-ui";
import { ExperimentalBadge } from "../shared/ExperimentalBadge";
import { StageChoiceCard } from "../shared/StageChoiceCard";
import { StageDialogContent } from "../shared/StageDialogContent";
import { SettingRow, SettingSection, type SettingSectionMeta } from "./SettingChrome";

export interface CodemodeSettingsSectionOption<T extends string> {
	readonly value: T;
	readonly label: string;
	readonly description: string;
}

export interface CodemodeSettingRowViewProps<T extends string> {
	/** Row title; defaults to `title`. */
	rowTitle?: string;
	title: string;
	/** Optional badge text beside the stage title. */
	badgeLabel?: string;
	levelsLabel: string;
	/** What codemode is, in one sentence: the row's hint and the stage's lead. */
	intro: string;
	benefitsTitle: string;
	benefits: readonly string[];
	costTitle: string;
	costs: readonly string[];
	options: readonly CodemodeSettingsSectionOption<T>[];
	value: T;
	onChange: (value: T) => void;
	footnote: string;
	closeLabel: string;
	border?: boolean;
}

export interface CodemodeSettingsSectionViewProps<T extends string>
	extends Omit<CodemodeSettingRowViewProps<T>, "rowTitle" | "border"> {
	section: SettingSectionMeta;
}

function BulletList({ title, items }: { title: string; items: readonly string[] }): JSX.Element {
	return (
		<div className="mt-6">
			<div className="text-[12px] font-medium text-foreground">{title}</div>
			<ul className="mt-1.5 space-y-1 text-[12px] leading-relaxed text-muted-foreground">
				{items.map((item) => (
					<li key={item}>{item}</li>
				))}
			</ul>
		</div>
	);
}

/**
 * Codemode setting row: displays the current level and opens a stage dialog where the levels
 * are explained and picked; a pick applies at once and the stage stays open.
 */
export function CodemodeSettingRowView<T extends string>({
	rowTitle,
	title,
	badgeLabel,
	levelsLabel,
	intro,
	benefitsTitle,
	benefits,
	costTitle,
	costs,
	options,
	value,
	onChange,
	footnote,
	closeLabel,
	border = true,
}: CodemodeSettingRowViewProps<T>): JSX.Element {
	const current = options.find((option) => option.value === value);
	const displayRowTitle = rowTitle ?? title;
	return (
		<SettingRow title={displayRowTitle} description={intro} border={border}>
			<Dialog.Root>
				<Dialog.Trigger asChild>
					<button
						type="button"
						aria-label={`${displayRowTitle}: ${current?.label ?? ""}`}
						className={cn(
							"flex h-8 w-fit items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium whitespace-nowrap outline-none transition-colors",
							SELECT_TRIGGER_CLASS,
						)}
					>
						<span className="min-w-0 truncate text-left text-foreground">{current?.label}</span>
						<span aria-hidden className="icon-[mdi--chevron-right] h-4 w-4 shrink-0 text-muted-foreground" />
					</button>
				</Dialog.Trigger>
				<StageDialogContent
					closeLabel={closeLabel}
					onOpenAutoFocus={(event) => event.preventDefault()}
					artwork={
						// The selected card's blue ring sits 4px outside it, so the group keeps that margin free.
						<div
							role="radiogroup"
							aria-label={levelsLabel}
							className="flex w-[min(400px,calc(100vw-64px))] flex-col gap-2 p-1.5"
						>
							{options.map((option) => {
								const selected = option.value === value;
								return (
									<StageChoiceCard
										key={option.value}
										role="radio"
										selected={selected}
										onClick={() => {
											if (!selected) onChange(option.value);
										}}
										className="flex w-full flex-col gap-1 px-4 py-3"
									>
										<span className="text-[13px] font-medium text-foreground">{option.label}</span>
										<span className="text-[12px] leading-relaxed text-muted-foreground">{option.description}</span>
									</StageChoiceCard>
								);
							})}
						</div>
					}
				>
					<Dialog.Title className="flex flex-wrap items-center gap-2 text-[20px] font-semibold text-foreground">
						{title}
						{badgeLabel ? <ExperimentalBadge label={badgeLabel} /> : null}
					</Dialog.Title>
					<Dialog.Description className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
						{intro}
					</Dialog.Description>
					<BulletList title={benefitsTitle} items={benefits} />
					<BulletList title={costTitle} items={costs} />
					<p className="mt-6 text-[11px] leading-relaxed text-muted-foreground">{footnote}</p>
				</StageDialogContent>
			</Dialog.Root>
		</SettingRow>
	);
}

/**
 * Standalone Codemode section wrapping `CodemodeSettingRowView`.
 */
export function CodemodeSettingsSectionView<T extends string>({
	section,
	...rowProps
}: CodemodeSettingsSectionViewProps<T>): JSX.Element {
	return (
		<SettingSection section={section} title={rowProps.title}>
			<CodemodeSettingRowView {...rowProps} rowTitle={rowProps.levelsLabel} border={false} />
		</SettingSection>
	);
}
