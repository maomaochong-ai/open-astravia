import { ButtonGroup, ButtonGroupItem } from "@astravia-org/ui/button-group";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@astravia-org/ui/dropdown-menu";
import { cn } from "@astravia-org/ui/utils";
import { type JSX, type ReactNode, type RefObject, useLayoutEffect, useRef } from "react";
import { useHeaderCrowded } from "../app-shell/header-crowding";
import { type HiddenTabEntryView, TabMenuItem } from "./PluginTabPickerView";
import { tabShift, useTabStripReorder, useTabStripScroll } from "./use-tab-strip";

export interface StandaloneTabItem {
	readonly key: string;
	readonly label: string;
	readonly icon?: ReactNode;
	readonly badge?: number;
}

/** 「+」菜单里还能添加的标签卡；与分屏下拉共用同一个条目类型。 */
export type StandaloneAddableTabView = HiddenTabEntryView;

export interface StandaloneTabsViewProps {
	readonly sessionTitle: string;
	readonly sessionCrumb?: ReactNode;
	readonly sessionStatus: "idle" | "running" | "waiting";
	readonly tabs: readonly StandaloneTabItem[];
	readonly active: string | null;
	readonly addable: readonly StandaloneAddableTabView[];
	readonly onSelect: (key: string | null) => void;
	readonly onClose: (key: string) => void;
	readonly onAdd: (key: string) => void;
	readonly onReorder: (keys: string[]) => void;
	readonly onTabContextMenu?: (key: string, point: { readonly x: number; readonly y: number }) => void;
	readonly labels: {
		readonly tabList: string;
		readonly session: string;
		readonly add: string;
		readonly close: string;
		readonly running: string;
		readonly waiting: string;
	};
}

function TabIcon({ icon, className }: { readonly icon: ReactNode; readonly className?: string }): JSX.Element {
	if (typeof icon === "string") return <span aria-hidden className={cn(icon, "h-3.5 w-3.5 shrink-0", className)} />;
	return (
		<span
			aria-hidden
			className={cn("flex h-3.5 w-3.5 shrink-0 items-center justify-center [&>svg]:h-full [&>svg]:w-full", className)}
		>
			{icon}
		</span>
	);
}

/**
 * 标签是幽灵态的 ButtonGroup：没有容器底，当前标签是一颗 GlassButton 的样子，其余悬停才有底色，相邻标签之间一条细竖线。
 * 当前标签两侧不画线，底色已经把它和邻居分开。用 ::after 是因为幽灵态会关掉子项的 ::before。
 * 一格里有「切换」和「关闭」两个按钮，ButtonGroupItem 只能是单个按钮，所以格子自己画同一套状态。
 */
const TAB_SHELL_CLASS = "group/tab relative flex shrink-0 rounded-full transition-colors";

/**
 * `@astravia-org/ui/glass-button` 目前还没有导出 surface class，这里按 GlassButton 同一套 token 写一份。
 * 顶栏底是纯色，不需要模糊；标签条会裁剪内容，带外投影会被切出直角，只保留内侧亮边。
 */
const ACTIVE_TAB_SURFACE_CLASS =
	"shadow-none bg-foreground/[0.11] dark:bg-white/[0.08] dark:shadow-[inset_0_1px_0_rgb(255_255_255/0.12),inset_0_-1px_0_rgb(255_255_255/0.05),inset_0_0_20px_rgb(255_255_255/0.03)]";
const TAB_DIVIDER_CLASS =
	"after:pointer-events-none after:absolute after:top-1/2 after:-left-[4.5px] after:h-3.5 after:w-px after:-translate-y-1/2 after:bg-foreground/15";
/** 拖起来的标签浮在别的标签上面，底色必须不透明。投影要小：标签条上下只留 8px，大投影会被裁出直角。 */
const TAB_DRAGGING_CLASS =
	"z-10 cursor-grabbing bg-[color-mix(in_srgb,var(--foreground)_14%,var(--background))] shadow-sm transition-none";
const TAB_BUTTON_CLASS =
	"flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-full pl-3 text-[13px] font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring aria-selected:text-foreground";

/** 标签底：当前标签用 GlassButton 的材质，其余平时没有底。 */
function tabSurface(active: boolean): {
	readonly className: string;
	readonly "data-active"?: true;
	readonly "data-slot"?: string;
	readonly "data-variant"?: string;
} {
	if (!active) return { className: "hover:bg-foreground/[0.07]" };
	return {
		className: ACTIVE_TAB_SURFACE_CLASS,
		"data-active": true,
		"data-slot": "glass-button",
		"data-variant": "glass",
	};
}

function TabLabel({ children }: { readonly children: string }): JSX.Element {
	return (
		<span
			className={cn(
				"-mr-3 min-w-0 flex-1 overflow-hidden whitespace-nowrap text-left",
				"[mask-image:linear-gradient(to_right,#000_calc(100%-0.75rem),transparent)]",
				"group-[:hover:not([data-active])]/tab:[mask-image:linear-gradient(to_right,#000_calc(100%-2.5rem),transparent_calc(100%-1.5rem))]",
			)}
		>
			<span className="pr-3">{children}</span>
		</span>
	);
}

function AddTabMenu({
	label,
	entries,
	onAdd,
}: {
	readonly label: string;
	readonly entries: readonly HiddenTabEntryView[];
	readonly onAdd: (key: string) => void;
}): JSX.Element {
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<ButtonGroupItem
					title={label}
					aria-label={label}
					className="h-8"
					icon={<span aria-hidden className="icon-[mdi--plus] h-4 w-4" />}
				/>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="start" className="max-h-80 w-56">
				{entries.map((entry) => (
					<TabMenuItem key={entry.key} entry={entry} onSelect={onAdd} />
				))}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

function useHeaderDemand({
	rootRef,
	sessionRef,
	crumbRef,
	stripRef,
}: Record<"rootRef" | "sessionRef" | "crumbRef" | "stripRef", RefObject<HTMLDivElement | null>>): void {
	const measure = (): void => {
		const root = rootRef.current;
		const session = sessionRef.current;
		const crumb = crumbRef.current;
		const strip = stripRef.current;
		if (!root || !session || !crumb || !strip) return;
		const hiddenCrumb = crumb.dataset.compact ? crumb.offsetWidth : 0;
		const hiddenTabs = strip.scrollWidth - strip.clientWidth;
		const visible = Array.from(root.children).reduce((sum, child) => sum + (child as HTMLElement).offsetWidth, 0);
		root.dataset.headerDemand = String(visible + hiddenCrumb + hiddenTabs);
	};
	useLayoutEffect(measure);
	// biome-ignore lint/correctness/useExhaustiveDependencies: 只读 ref，挂载时订阅一次
	useLayoutEffect(() => {
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(measure);
		for (const ref of [sessionRef, crumbRef, stripRef]) if (ref.current) observer.observe(ref.current);
		return () => observer.disconnect();
	}, []);
}

/** 独立模式的顶栏标签：第一个是会话（固定，不能关闭、不参与排序），后面是活动面板的标签卡，末尾是添加。 */
export function StandaloneTabsView({
	sessionTitle,
	sessionCrumb,
	sessionStatus,
	tabs,
	active,
	addable,
	onSelect,
	onClose,
	onAdd,
	onReorder,
	onTabContextMenu,
	labels,
}: StandaloneTabsViewProps): JSX.Element {
	const { stripRef, overflow, onScroll, onWheel } = useTabStripScroll(active, tabs.length);
	const reorder = useTabStripReorder({ keys: tabs.map((tab) => tab.key), stripRef, onReorder });
	const { drag } = reorder;
	const crowded = useHeaderCrowded();
	const rootRef = useRef<HTMLDivElement>(null);
	const sessionRef = useRef<HTMLDivElement>(null);
	const crumbRef = useRef<HTMLDivElement>(null);
	useHeaderDemand({ rootRef, sessionRef, crumbRef, stripRef });
	const statusLabel =
		sessionStatus === "waiting" ? labels.waiting : sessionStatus === "running" ? labels.running : undefined;
	const sessionSurface = tabSurface(active === null);
	return (
		<div ref={rootRef} className="group/standalone-tabs no-drag flex min-w-0 items-center gap-1">
			<ButtonGroup variant="ghost" role="tablist" aria-label={labels.tabList} className="min-w-0 p-0">
				<div
					ref={sessionRef}
					{...sessionSurface}
					className={cn(TAB_SHELL_CLASS, sessionSurface.className)}
				>
					<div
						ref={crumbRef}
						data-compact={crowded || undefined}
						className={cn("pointer-events-none flex pl-3 empty:hidden", crowded && "invisible absolute w-max")}
					>
						{sessionCrumb}
					</div>
					<button
						type="button"
						role="tab"
						aria-selected={active === null}
						title={sessionTitle}
						onClick={() => onSelect(null)}
						className={cn(
							TAB_BUTTON_CLASS,
							"flex-none pr-3 after:absolute after:inset-0 after:rounded-full",
							!crowded && "[:not(:empty)+&]:pl-2",
						)}
					>
						{statusLabel ? (
							<span
								role="img"
								aria-label={statusLabel}
								title={statusLabel}
								className={cn(
									"h-1.5 w-1.5 shrink-0 rounded-full",
									sessionStatus === "waiting" ? "bg-amber-400" : "astravia-live-dot bg-primary",
								)}
							/>
						) : null}
						<span className="whitespace-nowrap">{labels.session}</span>
					</button>
				</div>
				<div
					ref={stripRef}
					onScroll={onScroll}
					onWheel={onWheel}
					className={cn(
						"no-scrollbar -my-2 flex min-w-0 items-center gap-2 overflow-x-auto overflow-y-hidden overscroll-x-contain py-2",
						tabs.length > 0 && "pl-2",
						overflow.start &&
							overflow.end &&
							"[mask-image:linear-gradient(to_right,transparent,#000_1.25rem,#000_calc(100%-1.25rem),transparent)]",
						overflow.start && !overflow.end && "[mask-image:linear-gradient(to_right,transparent,#000_1.25rem)]",
						!overflow.start &&
							overflow.end &&
							"[mask-image:linear-gradient(to_right,#000_calc(100%-1.25rem),transparent)]",
					)}
				>
					{tabs.map((tab, index) => {
						const surface = tabSurface(active === tab.key);
						return (
							<div
								key={tab.key}
								data-tabkey={tab.key}
								onContextMenu={(event) => {
									if (!onTabContextMenu) return;
									event.preventDefault();
									onTabContextMenu(tab.key, { x: event.clientX, y: event.clientY });
								}}
								{...(drag?.key === tab.key ? {} : surface)}
								className={cn(
									TAB_SHELL_CLASS,
									drag?.key !== tab.key && surface.className,
									"max-w-[180px]",
									!drag && active !== tab.key && active !== (tabs[index - 1]?.key ?? null) && TAB_DIVIDER_CLASS,
									drag &&
										(drag.key === tab.key
											? TAB_DRAGGING_CLASS
											: "transition-transform duration-150 ease-out motion-reduce:transition-none"),
								)}
								style={drag && drag.key !== tab.key ? { transform: `translateX(${tabShift(drag, index)}px)` } : undefined}
							>
								<button
									type="button"
									role="tab"
									aria-selected={active === tab.key}
									title={tab.label}
									onPointerDown={(event) => reorder.onPointerDown(event, tab.key)}
									onClick={() => {
										if (!reorder.isClickSuppressed()) onSelect(tab.key);
									}}
									onAuxClick={(event) => {
										if (event.button === 1) onClose(tab.key);
									}}
									className={cn(TAB_BUTTON_CLASS, "pr-3 group-data-[active]/tab:pr-7")}
								>
									{tab.icon != null ? <TabIcon icon={tab.icon} /> : null}
									<TabLabel>{tab.label}</TabLabel>
									{tab.badge && tab.badge > 0 ? (
										<span className="shrink-0 text-[10px] font-semibold tabular-nums text-primary group-[:hover:not([data-active])]/tab:invisible">
											{tab.badge > 99 ? "99+" : tab.badge}
										</span>
									) : null}
								</button>
								<button
									type="button"
									title={labels.close}
									aria-label={`${labels.close}: ${tab.label}`}
									onClick={() => onClose(tab.key)}
									className="absolute right-1 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground opacity-0 outline-none transition-[opacity,color,background-color] hover:bg-foreground/10 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-1 focus-visible:ring-ring group-hover/tab:opacity-100 group-data-[active]/tab:opacity-100"
								>
									<span aria-hidden className="icon-[mdi--close] h-3.5 w-3.5" />
								</button>
							</div>
						);
					})}
				</div>
			</ButtonGroup>
			{addable.length > 0 ? (
				<ButtonGroup
					variant="ghost"
					className="shrink-0 p-0 opacity-0 transition-opacity focus-within:opacity-100 group-hover/standalone-tabs:opacity-100 has-[[data-state=open]]:opacity-100"
				>
					<AddTabMenu label={labels.add} entries={addable} onAdd={onAdd} />
				</ButtonGroup>
			) : null}
		</div>
	);
}
