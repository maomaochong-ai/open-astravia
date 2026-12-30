import { Button } from "@shared/components/ui/button";
import { Popover, PopoverBubbleContent, PopoverContent, PopoverTrigger } from "@shared/components/ui/popover";
import { SegmentedControl } from "@shared/components/ui/segmented-control";
import { SELECT_TRIGGER_CLASS, Switch } from "@astravia-org/ui";
import { cn } from "@shared/lib/utils";
import { StepSlider } from "@astravia-org/ui/step-slider";
import { memo, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { SettingsAiAssist } from "../ai-assist";
import { SETTINGS_SECTION } from "../registry";
import { ChatAppearanceSettings } from "./ChatAppearanceSettings";
import { ColorThemePicker } from "./ColorThemePicker";
import { SessionLayoutSetting } from "./SessionLayoutSetting";
import { DecorPicker, OrnamentCard, TextureCard } from "./DecorPicker";
import { DownloadButtonPreview } from "./DownloadButtonPreview";
import { MotionSelect, SettingHeading, SettingRow, SettingSection } from "@astravia-org/theme-ui/settings";

import { type UiFontFamily, fontStack } from "@shared/theme/ui-font";
import type { AppIconChoice } from "@/shared/app-icon";
import { useSettingsPageHeader } from "./useSettingsPageHeader";
import type {
	AppearanceAppIconGroup,
	AppearanceAppIconOption,
	AppearanceCursorOption,
	AppearanceFontOption,
	AppearanceLanguageOption,
	AppearanceModeOption,
	AppearanceSettingsModel,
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

/** 界面大小：设置项右侧只放当前百分比，点开玻璃气泡（与 Tooltip 同一套外观）再拖滑块 / 恢复默认。 */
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
			<PopoverBubbleContent variant="glass" side="bottom" align="end" surfaceOpacity={0.95} className="w-[340px] p-3">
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
			</PopoverBubbleContent>
		</Popover>
	);
}

/** 设置项右侧的下拉式触发器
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
	onSelect: (id: AppIconChoice) => void;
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
					{shownGroup?.options.map((option) => {
						const name = option.pluginName ? `${option.label} · ${option.pluginName}` : option.label;
						return (
						<button
							key={option.id}
							type="button"
							title={name}
							aria-label={name}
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
						"h-14 w-14 transition-opacity",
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
						);
					})}
				</div>
			</PopoverContent>
		</Popover>
	);
}

function CursorPicker({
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
					<SessionLayoutSetting />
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
					{model.themePairing && (
						// 高度固定：恢复按钮出现和消失时，下面的设置项不跟着跳。
						<div className="mt-4 flex min-h-8 items-center justify-between gap-4">
							<p className="text-[12px] text-muted-foreground">{model.labels.themePairing[model.themePairing]}</p>
							{model.themePairing === "changed" && (
								<Button variant="secondary" size="sm" onClick={model.actions.restoreThemePairing}>
									{model.labels.themePairing.restore}
								</Button>
							)}
						</div>
					)}
				</div>
			)}

			<div className="mb-10">
				<ChatAppearanceSettings
					chatBackgroundId={model.chatBackgroundId}
					chatBackgroundOptions={model.chatBackgroundOptions}
					onBackgroundChange={model.actions.setChatBackground}
				/>
			</div>

			{/* 新会话页装饰：装饰件与纹理两个设置项，点开舞台挑选；两项都只影响新会话页。 */}
			<div className="mb-10">
				<SettingSection
					title={model.labels.newSessionDecorTitle}
					section={SETTINGS_SECTION["appearance-ornament"]}
					description={model.labels.newSessionDecorHint}
				>
					<SettingRow title={model.labels.sections.ornament} description={model.labels.ornamentHint}>
						<DecorPicker
							active={model.ornamentOptions.find((option) => option.active)?.label}
							labels={{ title: model.labels.sections.ornament, ...model.labels.colorThemes }}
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
								labels={{ title: model.labels.sections.texture, ...model.labels.colorThemes }}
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
								<CursorPicker
									active={model.cursorOptions.find((option) => option.active)?.label}
									ariaLabel={model.labels.sections.cursor}
								>
									{model.cursorOptions.map((option) => (
										<CursorCard key={option.id} {...option} onSelect={model.actions.setCursor} />
									))}
								</CursorPicker>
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
