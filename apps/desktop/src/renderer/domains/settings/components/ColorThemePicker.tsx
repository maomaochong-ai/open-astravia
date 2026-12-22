import { cn } from "@shared/lib/utils";
import { previewPalette } from "@shared/theme/themes";
import { StageDialogContent } from "@astravia-org/theme-ui/shared";
import { Dialog as DialogPrimitive } from "radix-ui";
import { memo } from "react";
import type { AppearanceColorThemeOption, AppearancePoint } from "./useAppearanceSettingsModel";

/** 设置页里最多占三行三列，再多就把最后一格换成「查看更多」。 */
const INLINE_LIMIT = 9;

const BLOB_LAYOUT: { left: string; top: string; w: string; h: string; rotate: number }[] = [
	{ left: "-15%", top: "-20%", w: "75%", h: "75%", rotate: -8 },
	{ left: "55%", top: "-15%", w: "70%", h: "70%", rotate: 12 },
	{ left: "-10%", top: "55%", w: "70%", h: "75%", rotate: 18 },
	{ left: "45%", top: "50%", w: "75%", h: "70%", rotate: -14 },
	{ left: "25%", top: "20%", w: "55%", h: "60%", rotate: 6 },
];

const ThemeCard = memo(function ThemeCard({
	theme,
	active,
	onSelect,
}: {
	theme: AppearanceColorThemeOption;
	active: boolean;
	onSelect: (id: string, point: AppearancePoint) => void;
}): JSX.Element {
	const palette = previewPalette(theme);
	const colors = [palette.primary, palette.accent, palette.ring, palette.chart1, palette.chart2];
	return (
		<button
			type="button"
			aria-pressed={active}
			onClick={(event) => onSelect(theme.id, { x: event.clientX, y: event.clientY })}
			className="group flex flex-col items-stretch gap-2 text-left [contain:layout_style]"
		>
			<div
				className={cn(
					// 选中描边与 StageChoiceCard 一致：隔一圈底色描一道 ring 环（ring-ring token），不跟随正在挑选的主题色；悬停只做轻微变暗。
					"relative aspect-[16/9] w-full overflow-hidden rounded-lg border border-border/60 transition-[border-color,opacity] [contain:layout_style_paint] group-hover:opacity-90",
					active ? "ring-1 ring-ring ring-offset-2 ring-offset-background" : "",
				)}
				style={{ background: palette.background }}
			>
				<div className="absolute inset-0 flex items-center justify-center">
					{/* 色斑的柔边用径向渐变画，不用 filter: blur——大半径模糊要整块离屏栅格化，
					    冷启动后首次进外观页会叠在首帧上明显卡一下。 */}
					<div className="relative aspect-square w-[180%]">
						{BLOB_LAYOUT.map((b, i) => (
							<div
								key={`${theme.id}-${i}`}
								className="absolute"
								style={{
									left: b.left,
									top: b.top,
									width: b.w,
									height: b.h,
									transform: `rotate(${b.rotate}deg)`,
								}}
							>
								<div
									className="h-full w-full"
									style={{ background: `radial-gradient(closest-side, ${colors[i]} 45%, transparent)` }}
								/>
							</div>
						))}
					</div>
				</div>
				<div
					className="absolute left-1/2 top-1/2 w-[72%] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-md"
					style={{
						background: palette.card,
						border: `1px solid ${palette.border}`,
						boxShadow: "0 4px 12px rgba(0,0,0,0.25)",
					}}
				>
					<div className="flex items-center gap-1 px-1.5 py-1" style={{ borderBottom: `1px solid ${palette.border}` }}>
						<span className="h-1 w-1 rounded-full" style={{ background: palette.destructive }} />
						<span className="h-1 w-1 rounded-full" style={{ background: palette.chart1 }} />
						<span className="h-1 w-1 rounded-full" style={{ background: palette.primary }} />
					</div>
					<div className="space-y-[5px] px-2 py-2.5">
						<div className="h-[3px] w-[80%] rounded-full" style={{ background: palette.foreground, opacity: 0.75 }} />
						<div className="h-[3px] w-[60%] rounded-full" style={{ background: palette.mutedForeground }} />
						<div className="h-[3px] w-[70%] rounded-full" style={{ background: palette.mutedForeground, opacity: 0.7 }} />
						<div className="h-[3px] w-[45%] rounded-full" style={{ background: palette.mutedForeground, opacity: 0.7 }} />
						<div className="flex items-center gap-1 pt-1.5">
							<span className="h-2.5 w-6 rounded-sm" style={{ background: palette.primary }} />
							<span className="h-2.5 w-4 rounded-sm" style={{ background: palette.accent }} />
						</div>
					</div>
				</div>
			</div>
			<span className={cn("text-[12px] transition-colors", active ? "font-medium text-foreground" : "text-muted-foreground")}>
				{theme.label}
				{theme.hint && <span className="block truncate text-[11px] font-normal text-muted-foreground">{theme.hint}</span>}
			</span>
		</button>
	);
});

/**
 * 折叠后留在设置页里的主题。当前主题排在后面时占住最后一格，
 * 否则用户在设置页里看不出自己正在用哪一款。
 */
function inlineThemes(
	themes: readonly AppearanceColorThemeOption[],
	activeId: string,
): readonly AppearanceColorThemeOption[] {
	if (themes.length <= INLINE_LIMIT) return themes;
	const head = themes.slice(0, INLINE_LIMIT - 1);
	const active = themes.find((theme) => theme.id === activeId);
	return !active || head.includes(active) ? head : [...head.slice(0, -1), active];
}

/** 主题颜色：少时全部平铺，多时留「查看更多」，点开在舞台里四列挑选，选完不关，方便接着比。 */
export function ColorThemePicker({
	themes,
	activeId,
	labels,
	onSelect,
}: {
	themes: readonly AppearanceColorThemeOption[];
	activeId: string;
	labels: { title: string; description: string; close: string; viewMore: string };
	onSelect: (id: string, point: AppearancePoint) => void;
}): JSX.Element {
	const inline = inlineThemes(themes, activeId);
	const rest = themes.filter((theme) => !inline.includes(theme));
	const renderCard = (theme: AppearanceColorThemeOption) => (
		<ThemeCard key={theme.id} theme={theme} active={activeId === theme.id} onSelect={onSelect} />
	);

	return (
		<div className="grid grid-cols-3 gap-4">
			{inline.map(renderCard)}
			{rest.length > 0 ? (
				<DialogPrimitive.Root>
					<DialogPrimitive.Trigger asChild>
						<button type="button" className="group flex flex-col items-stretch gap-2 text-left">
							<div
								aria-hidden
								className="flex aspect-[16/9] w-full flex-col items-center justify-center gap-2 rounded-lg bg-muted transition-colors group-hover:bg-accent"
							>
								<span className="flex gap-1">
									{rest.slice(0, 4).map((theme) => {
										const palette = previewPalette(theme);
										return (
											<span
												key={theme.id}
												className="flex h-6 w-6 items-end rounded-sm p-1"
												style={{ background: palette.background }}
											>
												<span className="h-1.5 w-full rounded-[2px]" style={{ background: palette.primary }} />
											</span>
										);
									})}
								</span>
								<span className="text-[11px] tabular-nums text-muted-foreground">+{rest.length}</span>
							</div>
							<span className="text-[12px] text-muted-foreground transition-colors group-hover:text-foreground">
								{labels.viewMore}
							</span>
						</button>
					</DialogPrimitive.Trigger>
					<StageDialogContent
						closeLabel={labels.close}
						onOpenAutoFocus={(event) => event.preventDefault()}
						artwork={
							<>
								<DialogPrimitive.Title className="sr-only">{labels.title}</DialogPrimitive.Title>
								<DialogPrimitive.Description className="sr-only">{labels.description}</DialogPrimitive.Description>
								<div className="grid w-[880px] max-w-full grid-cols-4 gap-x-5 gap-y-6">{themes.map(renderCard)}</div>
							</>
						}
					/>
				</DialogPrimitive.Root>
			) : null}
		</div>
	);
}
