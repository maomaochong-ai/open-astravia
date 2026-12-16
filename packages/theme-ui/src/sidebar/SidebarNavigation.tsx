import { useMemo, type JSX, type RefCallback } from "react";
import { useThemeComponent } from "@astravia-org/theme-sdk";
import type { NavIndicatorBounds, SidebarNavItem } from "@astravia-org/theme-sdk/sidebar";
import { cn } from "@astravia-org/ui/utils";
import { Popover, PopoverContent, PopoverTrigger } from "@astravia-org/ui/popover";
import { ThemeSurface } from "../appearance/ThemeSurface";
import { SidebarNavBadgeView } from "./SidebarNavBadgeView";
import { SidebarNavIcon } from "./SidebarNavIcon";
import { SidebarNavItemButton } from "./SidebarNavItemButton";
import { SidebarNavMorePanel, type SidebarNavMorePanelLabels } from "./SidebarNavMorePanel";
import { useSidebarNavDrag } from "./useSidebarNavDrag";

export interface SidebarNavigationProps {
	className?: string;
	classNames?: {
		indicator?: string;
		item?: string;
		itemBadge?: string;
		itemIcon?: string;
		itemLabel?: string;
	};
	/** 置顶区是否还有空位；满了则「更多」里的 pin 按钮置灰。 */
	canPinMore?: boolean;
	indicatorBounds: NavIndicatorBounds | null;
	items: readonly SidebarNavItem[];
	moreActive?: boolean;
	moreItems?: readonly SidebarNavItem[];
	moreLabel?: string;
	moreOpen?: boolean;
	/** 「更多」自定义面板文案；缺省时退化为不带自定义能力的旧列表。 */
	navCustomizeLabels?: SidebarNavMorePanelLabels;
	onItemClick: (item: SidebarNavItem) => void;
	onItemIntent?: (item: SidebarNavItem) => void;
	onMoreOpenChange?: (open: boolean) => void;
	onNavMove?: (key: string, region: "pinned" | "more", beforeKey: string | null) => void;
	onPinNavItem?: (key: string) => void;
	onResetNavLayout?: () => void;
	onUnpinNavItem?: (key: string) => void;
	setItemRef: (index: number) => RefCallback<HTMLButtonElement>;
	setMoreButtonRef?: RefCallback<HTMLButtonElement>;
}

const noop = (): void => {};

export function SidebarNavigation({
	className,
	classNames,
	canPinMore = true,
	indicatorBounds,
	items,
	moreActive = false,
	moreItems = [],
	moreLabel = "",
	moreOpen = false,
	navCustomizeLabels,
	onItemClick,
	onItemIntent,
	onMoreOpenChange,
	onNavMove,
	onPinNavItem,
	onResetNavLayout,
	onUnpinNavItem,
	setItemRef,
	setMoreButtonRef,
}: SidebarNavigationProps): JSX.Element {
	const ThemeNavItemButton = useThemeComponent("sidebar.navItem", SidebarNavItemButton);
	const hasMore = moreItems.length > 0;
	// 收纳项为当前路由时，触发器展示该项 label/icon；否则回落「更多」。
	const activeMoreItem = moreItems.find((item) => item.active);
	const triggerLabel = activeMoreItem?.label ?? moreLabel;
	const triggerIcon = activeMoreItem?.icon ?? "icon-[solar--alt-arrow-down-linear]";
	// 未展开且未选中收纳项时，icon/label 降到 50% 透明度，弱化次要入口。
	const moreIdle = !moreOpen && !activeMoreItem;
	// 自定义能力是可选的：主题若只传了 items/moreItems，行为与改造前一致。
	const customizable = onNavMove !== undefined && navCustomizeLabels !== undefined;

	const itemsByRegion = useMemo(() => ({ pinned: items, more: moreItems }), [items, moreItems]);
	const drag = useSidebarNavDrag(onNavMove ?? noop, itemsByRegion);

	return (
		<nav className={cn("relative flex flex-col gap-0.5 px-1.5 pb-1 pt-2", className)}>
			{indicatorBounds && (
				// 纵向用测量出的 top/height 直接落位（无补间）；横向不吃测量值，靠 inset-x
				// 跟着 <nav> 内容宽度走——拖宽侧边栏时宽度是实时写进 DOM 的，不会重渲染，
				// 测量宽度要等松手才更新，指示条就会短一截。
				<span
					data-sidebar-nav-indicator=""
					className={cn(
						"pointer-events-none absolute inset-x-1.5 top-0 z-10 overflow-visible rounded-md bg-accent",
						classNames?.indicator,
					)}
					style={{
						transform: `translate3d(0, ${indicatorBounds.top}px, 0)`,
						height: indicatorBounds.height,
					}}
				>
					<ThemeSurface slot="sidebar.navigationIndicator" />
				</span>
			)}
			{items.map((item, index) => {
				const dragProps = customizable ? drag.itemProps(item, "pinned") : undefined;
				return (
					<div
						key={item.key}
						className={cn("relative", drag.draggingKey === item.key && "opacity-40")}
						{...(dragProps
							? {
									draggable: dragProps.draggable,
									onDragStart: dragProps.onDragStart,
									onDragEnd: dragProps.onDragEnd,
									onDragOver: dragProps.onDragOver,
									onDrop: dragProps.onDrop,
								}
							: {})}
					>
						{customizable && drag.isDropBefore(item.key, "pinned") && (
							<span aria-hidden className="pointer-events-none absolute inset-x-1 -top-px z-30 h-px bg-primary" />
						)}
						<ThemeNavItemButton
							className={cn("w-full", classNames?.item)}
							classNames={{
								badge: classNames?.itemBadge,
								icon: classNames?.itemIcon,
								label: classNames?.itemLabel,
							}}
							item={item}
							onClick={() => onItemClick(item)}
							onFocus={() => onItemIntent?.(item)}
							onMouseEnter={() => onItemIntent?.(item)}
							ref={setItemRef(index)}
						/>
					</div>
				);
			})}
			{hasMore && (
				<Popover open={moreOpen} onOpenChange={onMoreOpenChange}>
					<PopoverTrigger asChild>
						<button
							ref={setMoreButtonRef}
							type="button"
							title={triggerLabel}
							className={cn(
								"no-drag relative z-20 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-[13px] outline-none transition-colors focus-visible:bg-accent/50",
								moreActive || moreOpen ? "font-semibold text-foreground" : "text-foreground hover:bg-accent/50",
								classNames?.item,
							)}
						>
							<SidebarNavIcon
								icon={triggerIcon}
								iconUrl={activeMoreItem?.iconUrl}
								className={cn(
									"relative z-10 transition-[opacity,transform] duration-200",
									// 未选中收纳项时 leading 即 chevron，打开菜单时旋转。
									!activeMoreItem && moreOpen && "rotate-180",
									moreIdle && "opacity-50",
									classNames?.itemIcon,
								)}
							/>
							<span
								className={cn(
									"relative z-10 min-w-0 flex-1 truncate text-left transition-opacity duration-200",
									moreIdle && "opacity-50",
									classNames?.itemLabel,
								)}
							>
								{triggerLabel}
							</span>
							{activeMoreItem && (
								<span
									className={cn(
										"icon-[solar--alt-arrow-down-linear] relative z-10 h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform duration-200",
										moreOpen && "rotate-180",
									)}
								/>
							)}
						</button>
					</PopoverTrigger>
					<PopoverContent
						side="right"
						align="start"
						// 负偏移让弹层压进侧栏一点，不要飘在侧栏外面。
						sideOffset={-40}
						// 外观（无边框、大圆角、柔和投影）由 PopoverContent 基础样式统一提供，这里只管尺寸。
						className="w-[240px] gap-0.5 overflow-hidden p-2"
					>
						{customizable && navCustomizeLabels ? (
							<SidebarNavMorePanel
								canPinMore={canPinMore}
								drag={drag}
								labels={navCustomizeLabels}
								moreItems={moreItems}
								pinnedItems={items}
								onItemClick={(item) => {
									onItemClick(item);
									onMoreOpenChange?.(false);
								}}
								onItemIntent={onItemIntent}
								onPin={onPinNavItem ?? noop}
								onUnpin={onUnpinNavItem ?? noop}
								onReset={onResetNavLayout ?? noop}
							/>
						) : (
							moreItems.map((item) => (
								<button
									key={item.key}
									type="button"
									title={item.title ?? item.label}
										onClick={() => {
											onItemClick(item);
											onMoreOpenChange?.(false);
										}}
										onFocus={() => onItemIntent?.(item)}
										onMouseEnter={() => onItemIntent?.(item)}
									className={cn(
										"flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] outline-none focus-visible:bg-accent/50",
										item.active
											? "bg-accent font-semibold text-foreground"
											: "text-foreground hover:bg-accent/50",
									)}
								>
									<SidebarNavIcon icon={item.icon} iconUrl={item.iconUrl} />
									<span className="truncate">{item.label}</span>
									{item.badge && <SidebarNavBadgeView badge={item.badge} />}
								</button>
							))
						)}
					</PopoverContent>
				</Popover>
			)}
		</nav>
	);
}
