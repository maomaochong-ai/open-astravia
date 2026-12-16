import { PixelMarioBlocks } from "@shared/components/mario/PixelMarioBlocks";
import { Button } from "@shared/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@shared/components/ui/popover";
import { SegmentedControl } from "@shared/components/ui/segmented-control";
import { SELECT_TRIGGER_CLASS, Switch } from "@astravia-org/ui";
import { cn } from "@shared/lib/utils";
import { PluginBackgroundLayer } from "@shared/components/plugin-decor/PluginBackgroundLayer";
import {
	isNewSessionTextureId,
	NEW_SESSION_TEXTURE_COMPONENTS,
} from "@shared/theme/new-session-texture";
import type { OrnamentId } from "@shared/theme/ornament";
import type { ThemeDef } from "@shared/theme/tokens";
import { StepSlider } from "@astravia-org/ui/step-slider";
import { memo, useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { SettingsAiAssist } from "../ai-assist";
import type { ChatBackgroundId } from "@shared/theme/chat-appearance";
import { SETTINGS_SECTION } from "../registry";
import { ChatAppearanceSettings } from "./ChatAppearanceSettings";
import { ColorThemePicker } from "./ColorThemePicker";
import { DownloadButtonPreview } from "./DownloadButtonPreview";
import { MotionSelect, SettingHeading, SettingRow, SettingSection } from "@astravia-org/theme-ui/settings";

import { type UiFontFamily, fontStack } from "@shared/theme/ui-font";
import type { AppIconId } from "@/shared/app-icon";
import { useSettingsPageHeader } from "./useSettingsPageHeader";
import type {
	AppearanceAppIconGroup,
	AppearanceAppIconOption,
	AppearanceCursorOption,
	AppearanceOrnamentOption,
	AppearanceFontOption,
	AppearanceLanguageOption,
	AppearanceModeOption,
	AppearanceSettingsModel,
	AppearanceTextureOption,
	AppearanceUiThemeOption,
} from "./useAppearanceSettingsModel";

type ThemeMode = AppearanceModeOption["value"];
type SelectionPoint = { x: number; y: number };

function languageOptionLabel(option: AppearanceLanguageOption): JSX.Element {
	return (
		<span className="flex min-w-0 items-center gap-1.5">
			<span
				className={cn(
					option.value === "system" ? "icon-[mdi--monitor]" : "icon-[mdi--translate]",
					"h-4 w-4 shrink-0 text-muted-foreground",
				)}
			/>
			<span className="min-w-0 truncate">
				<span className="font-medium text-foreground">{option.native}</span>
				<span className="ml-1.5 text-[11px] font-normal text-muted-foreground">{option.alt}</span>
			</span>
		</span>
	);
}

const LanguageSelect = memo(function LanguageSelect({
	language,
	languages,
	onSelect,
	ariaLabel,
}: {
	language: string;
	languages: AppearanceLanguageOption[];
	onSelect: (lang: AppearanceLanguageOption["value"]) => void;
	ariaLabel: string;
}): JSX.Element {
	return (
		<MotionSelect
			aria-label={ariaLabel}
			value={language}
			onValueChange={(next) => onSelect(next as AppearanceLanguageOption["value"])}
			options={languages.map((option) => ({
				value: option.value,
				label: languageOptionLabel(option),
			}))}
		/>
	);
});

function SelectionCheckBadge(): JSX.Element {
	return (
		<span className="absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-full bg-background/85 shadow-sm backdrop-blur-sm">
			<span className="icon-[mdi--check] h-3.5 w-3.5 text-primary" />
		</span>
	);
}

// 无边框卡片合同：选中用「1px 内环 + 底色」表达，悬停只给柔和底色，不再画描边或改环。
const SELECTION_ACTIVE = "ring-1 ring-inset ring-primary/40 bg-primary/10";
const SELECTION_IDLE = "bg-card hover:bg-accent/50";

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
	theme: ThemeDef;
	active: boolean;
	onSelect: (id: string, point: SelectionPoint) => void;
}): JSX.Element {
	const palette = theme.dark;
	const colors = [palette.primary, palette.accent, palette.ring, palette.chart1, palette.chart2];
	return (
		<button
			type="button"
			onClick={(event) => onSelect(theme.id, { x: event.clientX, y: event.clientY })}
			className="group flex flex-col items-stretch gap-2 text-left"
		>
			<div
				className={cn(
					// 主题色预览本身带底色，选中只改 1px border 色，悬停不再改描边，只做轻微变暗反馈
					"relative aspect-[16/9] w-full overflow-hidden rounded-lg border transition-[border-color,opacity] group-hover:opacity-90",
					active ? "border-primary/50" : "border-border/60",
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
				{active && <SelectionCheckBadge />}
			</div>
			<span className={cn("text-[12px] transition-colors", active ? "font-medium text-foreground" : "text-muted-foreground")}>
				{theme.label}
			</span>
		</button>
	);
});

const UiThemeCard = memo(function UiThemeCard({
	active,
	disabled,
	hint,
	id,
	label,
	onSelect,
	palette,
	unavailable,
}: AppearanceUiThemeOption & {
	onSelect: (id: string) => void;
}): JSX.Element {
	return (
		<button
			type="button"
			disabled={disabled}
			onClick={() => onSelect(id)}
			className={cn(
				"group relative rounded-lg bg-card text-left transition-colors",
				active ? SELECTION_ACTIVE : SELECTION_IDLE,
				disabled && "cursor-not-allowed",
			)}
		>
			<div className="overflow-hidden rounded-lg">
				{/* 分隔线两端各让出 px-4，与卡片内容的缩进对齐；以前通栏的一条线在无边框卡片里显得很重。 */}
				<div className="relative aspect-[16/9] overflow-hidden after:pointer-events-none after:absolute after:inset-x-4 after:bottom-0 after:h-px after:bg-border/60 dark:after:bg-border">
					{palette ? (
						// 用主题自己的颜色画一块迷你窗口：底色、两张卡片、三枚色点。
						// 与聊天主题卡同一思路——预览随主题定义变，不是一张固定截图。
						<div
							aria-hidden="true"
							className={cn("flex h-full w-full flex-col justify-between p-3", disabled && "opacity-50")}
							style={{ backgroundColor: palette.background }}
						>
							<div className="flex flex-col gap-1.5">
								<div className="h-2 w-2/3 rounded-full" style={{ backgroundColor: palette.foreground, opacity: 0.7 }} />
								<div className="h-1.5 w-1/2 rounded-full" style={{ backgroundColor: palette.mutedForeground, opacity: 0.6 }} />
							</div>
							<div className="flex items-end justify-between gap-2">
								<div
									className="h-8 flex-1 rounded-md"
									style={{ backgroundColor: palette.card, border: `1px solid ${palette.border}` }}
								/>
								<div className="flex gap-1">
									<span className="size-2.5 rounded-full" style={{ backgroundColor: palette.primary }} />
									<span className="size-2.5 rounded-full" style={{ backgroundColor: palette.accent }} />
									<span className="size-2.5 rounded-full" style={{ backgroundColor: palette.ring }} />
								</div>
							</div>
						</div>
					) : (
						// 拿不到调色板：画一格中性底纹，不再回退到任何截图。
						<div
							aria-hidden="true"
							className={cn("h-full w-full bg-muted/60", disabled && "opacity-50")}
						/>
					)}
					{unavailable ? (
						<span className="absolute inset-0 flex items-center justify-center">
							<span
								aria-hidden="true"
								className="icon-[mdi--lock-outline] h-8 w-8 text-muted-foreground"
							/>
						</span>
					) : null}
				</div>
				<div className="px-3.5 pb-3 pt-3">
					<div className="text-[13px] font-medium text-card-foreground">{label}</div>
					<div className="mt-1 text-[11px] text-muted-foreground">{hint}</div>
				</div>
			</div>
			{active && !unavailable && <SelectionCheckBadge />}
		</button>
	);
});

function FontSelect({ label, value, options, onValueChange }: {
	label: string;
	value: UiFontFamily;
	options: AppearanceFontOption[];
	onValueChange: (family: UiFontFamily) => void;
}): JSX.Element {
	return (
		<MotionSelect
			aria-label={label}
			value={value}
			onValueChange={(next) => onValueChange(next as UiFontFamily)}
			// 每个选项用自己的字体栈渲染，展开就能看出字形差，不必再多一排卡片。
			options={options.map((option) => ({
				value: option.id,
				title: option.hint,
				label: <span style={{ fontFamily: fontStack(option.id) ?? undefined }}>{option.label}</span>,
			}))}
			// 字体选项的文案长度差异大（从「系统默认」到「黑体」），给一个下限免得触发器跟着抖。
			triggerClassName="min-w-[140px] shrink-0"
		/>
	);
}

/**
 * 装饰件预览：一枚 1:1 的方格，装饰件居中摆着，别的什么都不画。
 *
 * 早先这里画的是迷你新会话页（文字骨架 + 输入框），想表达「它会出现在哪儿」，
 * 但四张卡并排时骨架线比装饰件本身还抢眼，反而看不清挑的是什么。位置信息交给
 * 上方那句说明，方格只管把东西呈清楚。
 */
function OrnamentPreview({ id, preview }: { id: AppearanceOrnamentOption["id"]; preview?: string }): JSX.Element {
	return (
		<div className="flex h-full w-full items-center justify-center">
			{preview ? (
				<img
					alt=""
					className="pointer-events-none h-auto w-24 select-none object-contain"
					draggable={false}
					src={preview}
				/>
			) : id === "mario" ? (
				// 马里奥的砖块是画出来的，没有静帧；预览里直接把蘑菇顶出来，一眼看得出这块能顶。
				// 顶出来的蘑菇整个探到砖块上方，方格里按砖块居中会偏上，往下补半个蘑菇的高度。
				<PixelMarioBlocks unit={2.25} popped className="pointer-events-none translate-y-[19px]" />
			) : (
				// 「无」：用虚线圈标出这块空着的位置，而不是留一片看不出所以然的空白。
				// border 那档灰在浅色下几乎糊进卡片底色里，改用 muted-foreground 并加粗到 2px，
				// 圈里再补一枚斜杠，深浅两套主题下都一眼看得出这项是「空着」。
				<span className="flex h-12 w-12 items-center justify-center rounded-full border-2 border-dashed border-muted-foreground/50">
					<span className="icon-[mdi--close] h-5 w-5 text-muted-foreground/60" />
				</span>
			)}
		</div>
	);
}

/**
 * 方格选择卡：与本页「色彩主题」那组同构——方格预览在上、名字在下，选中只改 1px border 色。
 * 装饰件与纹理共用同一副壳，两组并排时才看得出是同一类选择。
 */
function DecorCard({
	active,
	children,
	hint,
	label,
	onSelect,
}: {
	active: boolean;
	children: ReactNode;
	hint: string;
	label: string;
	onSelect: () => void;
}): JSX.Element {
	return (
		<button
			type="button"
			onClick={onSelect}
			// 描述文字在方格里塞不下又不该丢，挂成 title 让需要的人悬停能看到。
			title={hint}
			className="group flex flex-col items-stretch gap-2 text-left"
		>
			<div
				className={cn(
					"relative aspect-square w-full overflow-hidden rounded-lg bg-card transition-colors",
					active ? SELECTION_ACTIVE : SELECTION_IDLE,
				)}
			>
				{children}
				{active && <SelectionCheckBadge />}
			</div>
			<span
				className={cn(
					"text-[12px] transition-colors",
					active ? "font-medium text-foreground" : "text-muted-foreground",
				)}
			>
				{label}
			</span>
		</button>
	);
}

/**
 * 纹理预览：方格里直接画一小块真的底衬，所见即所得。
 *
 * 复用新会话页那一档的实现而不是另画一张示意图：网格的疏密、淡出与那团光晕
 * 都由实现决定，另画一份迟早会和页面对不上。
 */
/**
 * 流光按整页尺寸算，原尺寸的色斑塞进这枚方格只剩一团均匀的光。
 * 预览里把光晕半径和色斑尺度按比例缩小、格距同步收紧，点阵才不至于只剩两三行。
 */
const AURORA_PREVIEW_VARS = {
	"--ns-aurora-radius": "60px",
	"--ns-aurora-field-scale": "0.12",
	"--ns-aurora-cell": "5px",
	"--ns-aurora-dot": "1.4px",
} as CSSProperties;

function TexturePreview({
	id,
	pluginBackground,
}: Pick<AppearanceTextureOption, "id" | "pluginBackground">): JSX.Element {
	if (pluginBackground) return <PluginBackgroundLayer background={pluginBackground} fade="none" />;
	const Texture = isNewSessionTextureId(id) ? NEW_SESSION_TEXTURE_COMPONENTS[id] : null;
	return (
		<div className="relative h-full w-full" style={id === "aurora" ? AURORA_PREVIEW_VARS : undefined}>
			{Texture ? (
				<Texture />
			) : (
				// 「无」与装饰件那档同款：虚线圈 + 斜杠，一眼看得出这项什么都不画。
				<span className="flex h-full w-full items-center justify-center">
					<span className="flex h-12 w-12 items-center justify-center rounded-full border border-dashed border-muted-foreground/50">
						<span className="icon-[mdi--close] h-5 w-5 text-muted-foreground/60" />
					</span>
				</span>
			)}
		</div>
	);
}

const OrnamentCard = memo(function OrnamentCard({
	active,
	hint,
	id,
	label,
	onSelect,
	preview,
}: AppearanceOrnamentOption & {
	onSelect: (id: AppearanceOrnamentOption["id"]) => void;
}): JSX.Element {
	return (
		<DecorCard active={active} hint={hint} label={label} onSelect={() => onSelect(id)}>
			<OrnamentPreview id={id} preview={preview} />
		</DecorCard>
	);
});

const CursorCard = memo(function CursorCard({
	active,
	hint,
	id,
	label,
	preview,
	onSelect,
}: AppearanceCursorOption & {
	onSelect: (id: AppearanceCursorOption["id"]) => void;
}): JSX.Element {
	return (
		<DecorCard active={active} hint={hint} label={label} onSelect={() => onSelect(id)}>
			<div className="flex h-full w-full items-center justify-center">
				{preview ? (
					<img
						alt=""
						className="pointer-events-none h-auto w-16 select-none object-contain"
						draggable={false}
						src={preview}
					/>
				) : (
					<span className="icon-[mdi--cursor-default-outline] h-10 w-10 text-muted-foreground" />
				)}
			</div>
		</DecorCard>
	);
});

const TextureCard = memo(function TextureCard({
	active,
	hint,
	id,
	label,
	onSelect,
	pluginBackground,
}: AppearanceTextureOption & {
	onSelect: (id: AppearanceTextureOption["id"]) => void;
}): JSX.Element {
	return (
		<DecorCard active={active} hint={hint} label={label} onSelect={() => onSelect(id)}>
			<TexturePreview id={id} pluginBackground={pluginBackground} />
		</DecorCard>
	);
});

/**
 * 外观模式：与语言同款下拉。主题切换的扩散动画需要点击坐标，下拉选项在浮层里、
 * 选中回调不带事件，所以在窗口层记下最近一次按下的位置。
 */
function ModeSelect({
	mode,
	options,
	onSelect,
	ariaLabel,
}: {
	mode: ThemeMode;
	options: AppearanceModeOption[];
	onSelect: (value: ThemeMode, point: SelectionPoint) => void;
	ariaLabel: string;
}): JSX.Element {
	const lastPoint = useRef<SelectionPoint>({ x: 0, y: 0 });
	useEffect(() => {
		const record = (event: PointerEvent) => {
			lastPoint.current = { x: event.clientX, y: event.clientY };
		};
		window.addEventListener("pointerdown", record, true);
		return () => window.removeEventListener("pointerdown", record, true);
	}, []);
	return (
		<MotionSelect
			value={mode}
			aria-label={ariaLabel}
			onValueChange={(next) => onSelect(next as ThemeMode, lastPoint.current)}
			options={options.map((option) => ({
				value: option.value,
				label: (
					<span className="flex min-w-0 items-center gap-1.5">
						<span className={cn(option.icon, "h-4 w-4 shrink-0 text-muted-foreground")} />
						<span className="truncate">{option.label}</span>
					</span>
				),
			}))}
		/>
	);
}

/** 松手后才应用：拖动时只改本地预览档位，避免整个界面跟着手实时重排。 */
export function UiZoomControl({ model }: { model: AppearanceSettingsModel }): JSX.Element {
	const { factor, stepIndex, steps } = model.uiZoom;
	const [draftIndex, setDraftIndex] = useState<number>();
	// 主进程确认的档位变了（快捷键、恢复默认），丢掉残留的预览。
	useEffect(() => setDraftIndex(undefined), [stepIndex]);
	const percent = (value: number) => `${Math.round(value * 100)}%`;
	const shownIndex = draftIndex ?? stepIndex;
	const commit = (index: number) => {
		setDraftIndex(undefined);
		const next = steps[index];
		if (next !== undefined && next !== factor) model.actions.setUiZoom(next);
	};
	return (
		<StepSlider
			labels={steps.map(percent)}
			index={shownIndex}
			showTicks
			fullWidth
			aria-label={model.labels.uiZoomSliderLabel}
			aria-valuetext={percent(steps[shownIndex] ?? factor)}
			onIndexChange={setDraftIndex}
			onIndexCommit={commit}
			onCancel={() => setDraftIndex(undefined)}
		/>
	);
}

/** 界面大小：设置项右侧只放当前百分比，点开 popover 再拖滑块 / 恢复默认。 */
function UiZoomPopover({ model }: { model: AppearanceSettingsModel }): JSX.Element {
	const { factor, default: defaultFactor } = model.uiZoom;
	return (
		<Popover>
			<PopoverTrigger asChild>
				<button
					type="button"
					// 与语言 / 外观模式的下拉触发器同一套外观，只是弹出的是滑块而不是选项列表。
					className={cn(
						// 与语言 / 外观模式的下拉触发器同源（SELECT_TRIGGER_CLASS），只是弹出的是滑块。
						"flex h-8 w-auto min-w-20 max-w-60 items-center justify-between gap-1.5 rounded-lg px-2.5 text-[12px] font-medium whitespace-nowrap text-foreground outline-none transition-colors",
						SELECT_TRIGGER_CLASS,
					)}
				>
					<span className="min-w-0 flex-1 truncate text-left tabular-nums">{Math.round(factor * 100)}%</span>
					<span className="icon-[mdi--chevron-down] ml-auto h-4 w-4 shrink-0 text-muted-foreground" />
				</button>
			</PopoverTrigger>
			<PopoverContent align="end" className="w-[340px] p-3">
				<div className="flex items-center gap-2">
					<div className="min-w-0 flex-1">
						<UiZoomControl model={model} />
					</div>
					<Button
						variant="ghost"
						size="icon-xs"
						title={model.labels.uiZoomReset}
						aria-label={model.labels.uiZoomReset}
						disabled={factor === defaultFactor}
						onClick={model.actions.resetUiZoom}
					>
						<span aria-hidden className="icon-[solar--restart-linear] h-3.5 w-3.5" />
					</Button>
				</div>
			</PopoverContent>
		</Popover>
	);
}

/** 设置项右侧的下拉式触发器：显示当前选项名，点开 popover 里是方格预览网格；选中后自动收起。 */
/**
 * 超椭圆（n=5）轮廓：图标本身是满铺方图，用 clip-path 裁成与系统应用图标同一形状的圆角方块。
 *
 * 早先用的是 `50 + 6·cos(4θ)` 这类极坐标扰动，四角被向内掐出腰线，看着不像应用图标而像一枚
 * 四瓣花；这里换成真正的超椭圆参数方程，曲线处处单调，四角与直边的过渡与 macOS 一致。
 */
const SQUIRCLE_CLIP = `polygon(${Array.from({ length: 72 }, (_, i) => {
	const t = (i / 72) * Math.PI * 2;
	const c = Math.cos(t);
	const s = Math.sin(t);
	const x = 50 + 50 * Math.sign(c) * Math.abs(c) ** (2 / 5);
	const y = 50 + 50 * Math.sign(s) * Math.abs(s) ** (2 / 5);
	return `${x.toFixed(2)}% ${y.toFixed(2)}%`;
}).join(",")}`;

function SquircleIcon({ className, src }: { className?: string; src: string }): JSX.Element {
	return (
		<img
			alt=""
			className={cn("pointer-events-none select-none object-cover", className)}
			draggable={false}
			src={src}
			style={{ clipPath: SQUIRCLE_CLIP }}
		/>
	);
}

/**
 * 单个入口：显示当前图标与名字，点开 popover 在里面挑。无背景卡片。
 * 图标按风格分组，popover 顶部用分段器切换，每次打开先停在当前图标所在的那组。
 */
function AppIconPicker({
	groups,
	onSelect,
}: {
	groups: AppearanceAppIconGroup[];
	onSelect: (id: AppIconId) => void;
}): JSX.Element | null {
	const [open, setOpen] = useState(false);
	const activeGroup = groups.find((group) => group.options.some((option) => option.active)) ?? groups[0];
	const [tabId, setTabId] = useState(activeGroup?.id);
	const current = activeGroup?.options.find((option) => option.active) ?? activeGroup?.options[0];
	if (!current) return null;
	const shownGroup = groups.find((group) => group.id === tabId) ?? activeGroup;
	return (
		<Popover
			open={open}
			onOpenChange={(next) => {
				if (next) setTabId(activeGroup?.id);
				setOpen(next);
			}}
		>
			<PopoverTrigger asChild>
				<button
					type="button"
					className={cn(
						"group flex h-10 items-center gap-2 rounded-lg px-2 text-[12px] font-medium outline-none transition-colors",
						SELECT_TRIGGER_CLASS,
					)}
				>
					<SquircleIcon src={current.preview} className="h-6 w-6 shrink-0" />
					<span className="min-w-0 flex-1 truncate text-left text-foreground">{current.label}</span>
					<span className="icon-[mdi--chevron-down] ml-auto h-4 w-4 shrink-0 text-muted-foreground" />
				</button>
			</PopoverTrigger>
			<PopoverContent align="end" className="w-[380px] p-3">
				<SegmentedControl
					className="mb-3 flex w-full [&>button]:flex-1"
					items={groups.map((group) => ({ key: group.id, label: group.label }))}
					value={shownGroup?.id ?? groups[0]?.id ?? "classic"}
					onChange={setTabId}
				/>
				{/* 五列下每组都正好两行，切换分组时 popover 高度不变。 */}
				<div className="grid grid-cols-5 gap-x-3 gap-y-3">
					{shownGroup?.options.map((option) => (
						<button
							key={option.id}
							type="button"
							title={option.label}
							onClick={() => {
								onSelect(option.id);
								setOpen(false);
							}}
							className="group flex w-full min-w-0 flex-col items-center gap-1.5 outline-none"
						>
							<span className="relative">
								<SquircleIcon
									src={option.preview}
									className={cn(
										"h-14 w-14 transition-transform group-hover:scale-105",
										option.active ? "" : "opacity-90 group-hover:opacity-100",
									)}
								/>
								{option.active && (
									<span className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-primary">
										<span className="icon-[mdi--check] h-3 w-3 text-primary-foreground" />
									</span>
								)}
							</span>
							{/* 名字放在图标宽度内截断：长名字（历史配置里的原始 id）不能横向压到邻格上。 */}
							<span
								className={cn(
									"block w-full truncate text-center text-[11px]",
									option.active ? "font-medium text-foreground" : "text-muted-foreground",
								)}
							>
								{option.label}
							</span>
						</button>
					))}
				</div>
			</PopoverContent>
		</Popover>
	);
}

function DecorPicker({
	active,
	ariaLabel,
	children,
}: {
	active?: string;
	ariaLabel: string;
	children: ReactNode;
}): JSX.Element {
	const [open, setOpen] = useState(false);
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger asChild>
				<button
					type="button"
					aria-label={ariaLabel}
					className={cn(
						"flex h-8 w-auto min-w-24 max-w-60 items-center justify-between gap-1.5 rounded-lg px-2.5 text-[12px] font-medium whitespace-nowrap text-foreground outline-none transition-colors",
						SELECT_TRIGGER_CLASS,
					)}
				>
					<span className="min-w-0 flex-1 truncate text-left">{active}</span>
					<span className="icon-[mdi--chevron-down] ml-auto h-4 w-4 shrink-0 text-muted-foreground" />
				</button>
			</PopoverTrigger>
			<PopoverContent align="end" className="w-[440px] p-3">
				{/* 选项卡的 onSelect 保持稳定（卡片是 memo 的）；选中后靠点击冒泡到这里收起 popover。 */}
				<div className="grid grid-cols-4 gap-3" onClick={() => setOpen(false)}>
					{children}
				</div>
			</PopoverContent>
		</Popover>
	);
}

export function AppearanceSettingsView({ model }: { model: AppearanceSettingsModel }): JSX.Element {
	useSettingsPageHeader({ title: model.labels.title, action: <SettingsAiAssist tabId="appearance" /> });
	return (
		<div className="mx-auto w-full max-w-[680px] px-8 pt-2 pb-4">

			{/* 语言 / 外观模式 / 界面大小 / 应用图标：同一张卡片里的四行；后三个分区锚点挂在各自行的包裹层上，供设置搜索定位。 */}
			<div className="mb-10">
				<SettingSection title="" section={SETTINGS_SECTION["appearance-language"]}>
					<SettingRow title={model.labels.sections.language}>
						<LanguageSelect
							language={model.language}
							languages={model.languages}
							onSelect={model.actions.changeLanguage}
							ariaLabel={model.labels.sections.language}
						/>
					</SettingRow>
					<div
						id={SETTINGS_SECTION["appearance-mode"].id}
						data-setting-section-id={SETTINGS_SECTION["appearance-mode"].id}
					>
						<SettingRow title={model.labels.sections.mode}>
							<ModeSelect
							mode={model.mode}
							options={model.modeOptions}
							onSelect={model.actions.changeMode}
							ariaLabel={model.labels.sections.mode}
						/>
						</SettingRow>
					</div>
					<div
						id={SETTINGS_SECTION["appearance-ui-zoom"].id}
						data-setting-section-id={SETTINGS_SECTION["appearance-ui-zoom"].id}
					>
						<SettingRow title={model.labels.sections.uiZoom}>
							<UiZoomPopover model={model} />
						</SettingRow>
					</div>
					<div
						id={SETTINGS_SECTION["appearance-app-icon"].id}
						data-setting-section-id={SETTINGS_SECTION["appearance-app-icon"].id}
					>
						<SettingRow title={model.labels.sections.appIcon} border={false}>
							<AppIconPicker groups={model.appIconGroups} onSelect={model.actions.setAppIcon} />
						</SettingRow>
					</div>
					{/*
					 * 字体与语言、外观模式、界面大小、应用图标同属一张卡片：它就是对「这个应用长什么样」的
					 * 同一类偏好，单独起一个分区只会多一层标题。选定后界面控件、会话正文、代码块、diff 与终端一起换。
					 */}
					<div
						id={SETTINGS_SECTION["appearance-font"].id}
						data-setting-section-id={SETTINGS_SECTION["appearance-font"].id}
						data-font-role="global"
					>
						<SettingRow title={model.labels.sections.font} border={false}>
							<FontSelect
								label={model.labels.sections.font}
								value={model.font}
								options={model.fontOptions}
								onValueChange={model.actions.setFont}
							/>
						</SettingRow>
					</div>
				</SettingSection>
			</div>

			{model.showUiTheme && (
				<div className="mb-10">
					<SettingHeading title={model.labels.sections.uiTheme} section={SETTINGS_SECTION["appearance-ui-theme"]} className="mb-4" />
					<div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-4">
						{model.uiThemes.map((theme) => (
							<UiThemeCard key={theme.id} {...theme} onSelect={model.actions.selectUiTheme} />
						))}
					</div>
				</div>
			)}

			{model.activeUiThemeId === "default" && (
				<div className="mb-10">
					<SettingHeading title={model.labels.sections.theme} section={SETTINGS_SECTION["appearance-theme"]} className="mb-4" />
					<ColorThemePicker
						themes={model.themes}
						activeId={model.themeName}
						labels={{ title: model.labels.sections.theme, ...model.labels.colorThemes }}
						onSelect={model.actions.changeThemeName}
					/>
				</div>
			)}

			<div className="mb-10">
				<ChatAppearanceSettings
					chatBackgroundId={model.chatBackgroundId}
					chatBackgroundOptions={model.chatBackgroundOptions}
					onBackgroundChange={model.actions.setChatBackground}
				/>
			</div>

			{/* 新会话页装饰：装饰件与纹理两个设置项，点开 popover 挑选；两项都只影响新会话页。 */}
			<div className="mb-10">
				<SettingSection
					title={model.labels.newSessionDecorTitle}
					section={SETTINGS_SECTION["appearance-ornament"]}
					description={model.labels.newSessionDecorHint}
				>
					<SettingRow title={model.labels.sections.ornament} description={model.labels.ornamentHint}>
						<DecorPicker
							active={model.ornamentOptions.find((option) => option.active)?.label}
							ariaLabel={model.labels.sections.ornament}
						>
							{model.ornamentOptions.map((option) => (
								<OrnamentCard key={option.id} {...option} onSelect={model.actions.setOrnament} />
							))}
						</DecorPicker>
					</SettingRow>
					<div
						id={SETTINGS_SECTION["appearance-texture"].id}
						data-setting-section-id={SETTINGS_SECTION["appearance-texture"].id}
					>
						<SettingRow title={model.labels.sections.texture} description={model.labels.textureHint}>
							<DecorPicker
								active={model.textureOptions.find((option) => option.active)?.label}
								ariaLabel={model.labels.sections.texture}
							>
								{model.textureOptions.map((option) => (
									<TextureCard
										key={option.id}
										{...option}
										onSelect={model.actions.setTexture}
									/>
								))}
								</DecorPicker>
							</SettingRow>
						</div>
						<div
							id={SETTINGS_SECTION["appearance-cursor"].id}
							data-setting-section-id={SETTINGS_SECTION["appearance-cursor"].id}
						>
							<SettingRow title={model.labels.sections.cursor} description={model.labels.cursorHint}>
								<DecorPicker
									active={model.cursorOptions.find((option) => option.active)?.label}
									ariaLabel={model.labels.sections.cursor}
								>
									{model.cursorOptions.map((option) => (
										<CursorCard key={option.id} {...option} onSelect={model.actions.setCursor} />
									))}
								</DecorPicker>
							</SettingRow>
						</div>
						<SettingRow
							title={model.labels.githubStarPrompt}
							description={model.labels.githubStarPromptHint}
							border={false}
						>
							<Switch
								checked={model.githubStarVisible}
								onCheckedChange={(checked) => model.actions.setGithubStarVisible(checked)}
								aria-label={model.labels.githubStarPrompt}
							/>
						</SettingRow>
					</SettingSection>
			</div>

			<div className="mb-10">
				<DownloadButtonPreview />
			</div>
		</div>
	);
}
