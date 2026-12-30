import { cn } from "@astravia-org/ui/utils";
import type { JSX, KeyboardEvent, ReactNode } from "react";
import { ScrollFade } from "../shared/ScrollFade";
import { StageChoiceCard } from "../shared/StageChoiceCard";

export interface StagePickerOptionView {
	readonly key: string;
	readonly title: string;
	readonly subtitle?: string;
	/** 一张是头像，多张拼成 2×2；都没有时用 `icon`。 */
	readonly avatarUrls?: readonly string[];
	/** iconify 类名，例如 `icon-[solar--folder-linear]`。 */
	readonly icon?: string;
	/** 自带造型的标识（如像素蜜蜂）：居中放进同一个格子，不加圆底也不裁切。优先于头像与 `icon`。 */
	readonly leading?: ReactNode;
	readonly selected: boolean;
	readonly disabled?: boolean;
	/** 键盘在搜索框里上下移动时停到的那一项。 */
	readonly highlighted?: boolean;
}

export interface StagePickerSectionView {
	/** 只有一组时可以不写标题，但仍要给 `listLabel` 让读屏念出列表名字。 */
	readonly label?: string;
	readonly listLabel?: string;
	readonly options: readonly StagePickerOptionView[];
}

export interface StagePickerListViewLabels {
	readonly searchPlaceholder: string;
	/** 列表上方「回到没选过」的那一行；列表里已经有卡片表达这个状态时不用给。 */
	readonly clear?: string;
	readonly empty: string;
	readonly loading?: string;
	readonly error?: string;
	readonly retry?: string;
}

export type StagePickerListStatus = "loading" | "error" | "ready";

export interface StagePickerListViewProps {
	readonly status?: StagePickerListStatus;
	readonly sections: readonly StagePickerSectionView[];
	readonly labels: StagePickerListViewLabels;
	readonly searchVisible: boolean;
	readonly query: string;
	/** 已经选了某一项时才出现 `labels.clear`：没选时它和关掉浮层是一回事。 */
	readonly clearVisible?: boolean;
	readonly onQueryChange: (query: string) => void;
	readonly onSearchKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
	readonly onSelect: (key: string | null) => void;
	readonly onRetry?: () => void;
}

/** 头像格子的边长；拼贴、单个头像和图标共用，标题因此在同一条竖线上对齐。 */
const LEADING_BOX = "h-10 w-10";
const MOSAIC_CELLS = 4;
/** 与 StageChoiceCard 同一档底色：浅色下舞台背景与 card 几乎同亮，要深一档才看得出轮廓。 */
const CARD_SURFACE = "bg-muted dark:bg-card";

/**
 * 舞台浮层里的单列选择列表：上下边缘随滚动渐隐，每一项是一张 StageChoiceCard。
 * 只管展示；放进 `StageDialogContent` 的 artwork 里用。
 */
export function StagePickerListView({
	status = "ready",
	sections,
	labels,
	searchVisible,
	query,
	clearVisible = false,
	onQueryChange,
	onSearchKeyDown,
	onSelect,
	onRetry,
}: StagePickerListViewProps): JSX.Element {
	const nothingVisible = sections.every((section) => section.options.length === 0);
	return (
		<div className="flex max-h-[calc(100vh-112px)] w-[min(380px,calc(100vw-64px))] flex-col">
			{searchVisible && (
				<label
					className={cn(
						CARD_SURFACE,
						"mx-1.5 mb-4 flex h-10 shrink-0 items-center gap-2.5 rounded-xl px-3.5 text-muted-foreground",
					)}
				>
					<span className="icon-[solar--magnifer-linear] h-4 w-4 shrink-0" aria-hidden />
					<input
						type="search"
						value={query}
						onChange={(event) => onQueryChange(event.target.value)}
						onKeyDown={onSearchKeyDown}
						placeholder={labels.searchPlaceholder}
						aria-label={labels.searchPlaceholder}
						className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground/60"
					/>
				</label>
			)}
			{/* 选中项的蓝色描边画在卡片外侧，四周留出余量，免得被滚动容器裁掉。 */}
			<ScrollFade edges="both" fadeSize={32} className="min-h-0 flex-1 overflow-y-auto p-1.5">
				{clearVisible && labels.clear && (
					<GhostRow icon="icon-[solar--close-circle-linear]" label={labels.clear} onClick={() => onSelect(null)} />
				)}
				{status === "loading" ? (
					<StageNote>{labels.loading}</StageNote>
				) : status === "error" ? (
					<div className="flex items-center justify-between gap-3 px-1 py-3">
						<p role="alert" className="text-[13px] text-destructive">
							{labels.error}
						</p>
						{onRetry && (
							<button
								type="button"
								onClick={onRetry}
								className={cn(
									CARD_SURFACE,
									"rounded-lg px-3 py-1.5 text-[12px] font-medium text-foreground transition-colors hover:bg-accent",
								)}
							>
								{labels.retry}
							</button>
						)}
					</div>
				) : nothingVisible ? (
					<div role="listbox" aria-label={sections[0]?.listLabel ?? sections[0]?.label}>
						<StageNote>{labels.empty}</StageNote>
					</div>
				) : (
					sections.map((section, index) =>
						section.options.length === 0 ? null : (
							<section key={section.label ?? index} className="mb-5 last:mb-0">
								{section.label && (
									<p className="px-1 pb-2 text-[12px] text-muted-foreground/70">{section.label}</p>
								)}
								<div
									role="listbox"
									aria-label={section.listLabel ?? section.label}
									className="flex flex-col gap-1.5"
								>
									{section.options.map((option) => (
										<StageOption key={option.key} option={option} onSelect={onSelect} />
									))}
								</div>
							</section>
						),
					)
				)}
			</ScrollFade>
		</div>
	);
}

function StageOption({
	option,
	onSelect,
}: {
	readonly option: StagePickerOptionView;
	readonly onSelect: (key: string) => void;
}): JSX.Element {
	const avatars = option.avatarUrls ?? [];
	return (
		<StageChoiceCard
			selected={option.selected}
			highlighted={option.highlighted}
			disabled={option.disabled}
			title={option.title}
			onClick={() => onSelect(option.key)}
			className="flex w-full items-center gap-3 px-3 py-2.5 disabled:opacity-50"
		>
			{option.leading ? (
				<span className={cn(LEADING_BOX, "flex shrink-0 items-center justify-center")}>{option.leading}</span>
			) : avatars.length > 1 ? (
				<AvatarMosaic avatarUrls={avatars} />
			) : avatars[0] ? (
				<img src={avatars[0]} alt="" className={cn(LEADING_BOX, "shrink-0 rounded-full object-cover")} />
			) : (
				<span
					className={cn(
						LEADING_BOX,
						"flex shrink-0 items-center justify-center rounded-full bg-background text-muted-foreground",
					)}
					aria-hidden
				>
					<span className={cn(option.icon ?? "icon-[solar--users-group-rounded-linear]", "h-5 w-5")} />
				</span>
			)}
			<span className="flex min-w-0 flex-1 flex-col gap-0.5">
				<span className="truncate text-[13px] font-medium text-foreground">{option.title}</span>
				{option.subtitle && (
					<span className="truncate text-[12px] text-muted-foreground/80">{option.subtitle}</span>
				)}
			</span>
		</StageChoiceCard>
	);
}

/** 次要操作：没有底色，只在悬停时出现。用户需要一眼看到的选项请做成列表里的卡片。 */
function GhostRow({
	icon,
	label,
	onClick,
}: {
	readonly icon: string;
	readonly label: string;
	readonly onClick: () => void;
}): JSX.Element {
	return (
		<button
			type="button"
			onClick={onClick}
			className="mb-3 flex w-full items-center justify-center gap-1.5 rounded-xl py-2 text-[12px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground dark:hover:bg-card"
		>
			<span className={cn(icon, "h-3.5 w-3.5 shrink-0")} aria-hidden />
			{label}
		</button>
	);
}

/** 多张头像的 2×2 拼贴，与单个头像占同样大小；超过四张时最后一格显示 +n。 */
function AvatarMosaic({ avatarUrls }: { readonly avatarUrls: readonly string[] }): JSX.Element {
	const overflow = avatarUrls.length > MOSAIC_CELLS ? avatarUrls.length - (MOSAIC_CELLS - 1) : 0;
	const shown = avatarUrls.slice(0, overflow ? MOSAIC_CELLS - 1 : MOSAIC_CELLS);
	return (
		<span className={cn(LEADING_BOX, "grid shrink-0 grid-cols-2 gap-0.5")} aria-hidden data-avatar-mosaic="true">
			{shown.map((url, index) => (
				<img key={`${url}:${index}`} src={url} alt="" className="h-full w-full rounded-full object-cover" />
			))}
			{overflow > 0 && (
				<span
					className="flex h-full w-full items-center justify-center rounded-full bg-accent text-[9px] tabular-nums text-muted-foreground"
					data-avatar-overflow={overflow}
				>
					+{overflow}
				</span>
			)}
		</span>
	);
}

function StageNote({ children }: { readonly children: ReactNode }): JSX.Element {
	return <p className="px-1 py-3 text-[13px] text-muted-foreground/70">{children}</p>;
}
