import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuTrigger,
} from "@astravia-org/ui/dropdown-menu";
import { cn } from "@astravia-org/ui/utils";
import type { JSX, ReactNode } from "react";

export const DEFAULT_PLUGIN_TAB_ICON = "icon-[solar--widget-5-linear]";

function TabIcon({ icon, className }: { icon: ReactNode; className?: string }): JSX.Element {
	if (typeof icon === "string") {
		return <span className={cn(icon, "h-4 w-4 shrink-0", className)} />;
	}
	return (
		<span
			className={cn(
				"flex h-4 w-4 shrink-0 items-center justify-center [&>svg]:h-full [&>svg]:w-full",
				className,
			)}
		>
			{icon}
		</span>
	);
}

/** "+"下拉里的一个条目：已隐藏的内置/动态 tab、宽度收纳的页签、可添加的面板。 */
export interface HiddenTabEntryView {
	readonly key: string;
	readonly label: string;
	readonly icon?: ReactNode;
	/** 可选副标题（如插件显示名）。 */
	readonly subtitle?: string;
}

/** 本地沿用的旧名字，等同 `HiddenTabEntryView`。 */
export type TabPickerEntryView = HiddenTabEntryView;

/** 标签卡菜单里的一项；分屏的下拉和独立模式的「+」共用。`stacked` 时副标题在标题下方，否则贴右。 */
export function TabMenuItem({
	entry,
	stacked = false,
	addable = false,
	keepOpen = false,
	onSelect,
}: {
	readonly entry: HiddenTabEntryView;
	readonly stacked?: boolean;
	/** 右侧带「添加」图标。 */
	readonly addable?: boolean;
	/** 选中后菜单不收起，方便连续操作。 */
	readonly keepOpen?: boolean;
	readonly onSelect: (key: string) => void;
}): JSX.Element {
	const subtitle = entry.subtitle && entry.subtitle !== entry.label ? entry.subtitle : null;
	return (
		<DropdownMenuItem
			textValue={entry.label}
			onSelect={(event) => {
				if (keepOpen) event.preventDefault();
				onSelect(entry.key);
			}}
		>
			<TabIcon icon={entry.icon ?? DEFAULT_PLUGIN_TAB_ICON} className="text-muted-foreground" />
			<span className="min-w-0 flex-1">
				<span className="block truncate">{entry.label}</span>
				{stacked && subtitle ? (
					<span className="block truncate text-[11px] leading-tight text-muted-foreground">{subtitle}</span>
				) : null}
			</span>
			{!stacked && subtitle ? (
				<span className="max-w-[45%] shrink-0 truncate text-[11px] text-muted-foreground">{subtitle}</span>
			) : null}
			{addable ? (
				<span aria-hidden className="icon-[solar--add-circle-linear] h-4 w-4 shrink-0 text-muted-foreground" />
			) : null}
		</DropdownMenuItem>
	);
}

export interface PluginTabPickerViewLabels {
	readonly menu: string;
	readonly moreTabs: string;
	readonly hiddenPanels: string;
	readonly availablePlugins: string;
}

export interface PluginTabPickerViewProps {
	/** 当前被隐藏、可点击恢复的 tab（内置/动态） */
	readonly hiddenTabs: readonly HiddenTabEntryView[];
	/** 恢复（取消隐藏）某个 tab */
	readonly onRestore: (key: string) => void;
	/** 因宽度不足被响应式收纳、未显示在标签栏上的页签（点击激活并自动让其挤回栏内） */
	readonly overflowTabs: readonly HiddenTabEntryView[];
	/** 激活某个被收纳的页签 */
	readonly onSelectOverflow: (key: string) => void;
	/** 已注册但未 attach 的插件 tab，以及内置的未添加面板（可添加池） */
	readonly availableTabs?: readonly HiddenTabEntryView[];
	/** 从可添加池挂上栏并激活 */
	readonly onAttachTab?: (key: string) => void;
	readonly labels: PluginTabPickerViewLabels;
}

/**
 * 活动面板 tab 栏右侧的下拉按钮：可添加面板（插件与内置）、宽度收纳页签、被手动隐藏的页签。
 * 有收纳项或可添加项时常显，否则 hover tab 栏才浮现。
 */
export function PluginTabPickerView({
	hiddenTabs,
	onRestore,
	overflowTabs,
	onSelectOverflow,
	availableTabs = [],
	onAttachTab,
	labels,
}: PluginTabPickerViewProps): JSX.Element {
	const hasOverflow = overflowTabs.length > 0;
	const hasAvailable = availableTabs.length > 0;

	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<button
					type="button"
					title={labels.menu}
					aria-label={labels.menu}
					// 右边距让图标中线对齐页头按钮组最右一项的中线（页头右内边距 12 + 组内边距 2 + 半个按钮 20 = 34）。
					className="mb-0.5 mr-5 flex h-7 min-w-7 shrink-0 items-center justify-center gap-0.5 rounded-md px-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
				>
					{hasOverflow && (
						<span className="text-[10px] font-semibold tabular-nums leading-none">
							{overflowTabs.length}
						</span>
					)}
					<span
						className={
							hasAvailable
								? "icon-[mdi--plus] h-4 w-4"
								: "icon-[solar--alt-arrow-down-linear] h-4 w-4"
						}
					/>
				</button>
			</DropdownMenuTrigger>
			{/* 面板多了以后列表会超出视口；DropdownMenuContent 自带可用高度上限与纵向滚动。 */}
			<DropdownMenuContent align="end" className="w-60">
				{availableTabs.length > 0 && onAttachTab && (
					<>
						<DropdownMenuLabel>{labels.availablePlugins}</DropdownMenuLabel>
						{availableTabs.map((tab) => (
							<TabMenuItem key={tab.key} entry={tab} stacked addable onSelect={onAttachTab} />
						))}
					</>
				)}
				{overflowTabs.length > 0 && (
					<>
						<DropdownMenuLabel>{labels.moreTabs}</DropdownMenuLabel>
						{overflowTabs.map((tab) => (
							<TabMenuItem key={tab.key} entry={tab} onSelect={onSelectOverflow} />
						))}
					</>
				)}
				{hiddenTabs.length > 0 && (
					<>
						<DropdownMenuLabel>{labels.hiddenPanels}</DropdownMenuLabel>
						{hiddenTabs.map((tab) => (
							<TabMenuItem key={tab.key} entry={tab} addable keepOpen onSelect={onRestore} />
						))}
					</>
				)}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
