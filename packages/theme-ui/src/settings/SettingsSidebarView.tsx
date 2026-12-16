import { type JSX, useCallback, useEffect, useRef } from "react";
import { cn } from "@astravia-org/ui";
import { settingsChildIconBackground } from "./settings-child-icon";

export interface SettingsSidebarChildItem {
	readonly key: string;
	readonly label: string;
	readonly icon: string;
	readonly iconUrl?: string;
	readonly title?: string;
}

export interface SettingsSidebarTabItem {
	readonly beta?: boolean;
	readonly icon: string;
	/** 图标底衬的 token 类（如 `bg-settings-icon-1`）；图标用白前景压在上面，不给则平铺图标。 */
	readonly iconBackgroundClass?: string;
	readonly key: string;
	readonly label: string;
	readonly title?: string;
	/** 可就地展开的下级入口；有值时点该行会在进入页面的同时就地展开。 */
	readonly children?: readonly SettingsSidebarChildItem[];
}

export interface SettingsSidebarGroup {
	readonly key: string;
	/** 分组标题；缺省表示不显示标题的尾段（如「更多选项」），宽态只用留白与上方组隔开。 */
	readonly label?: string;
	readonly items: readonly SettingsSidebarTabItem[];
}

export interface SettingsSidebarViewProps {
	readonly activeTab: string;
	readonly betaBadgeLabel: string;
	readonly narrow: boolean;
	readonly onSelectTab: (tab: string) => void;
	readonly onTabIntent?: (tab: string) => void;
	/** 下级入口不是设置标签，导航由宿主决定。 */
	readonly onSelectChild?: (key: string) => void;
	/** 当前正在显示的下级入口；它所属的标签会自动展开并高亮该项。 */
	readonly activeChildKey?: string;
	readonly groups: readonly SettingsSidebarGroup[];
}

/** 窄侧栏只剩图标，图标放大一档；比例与宽态一致（底衬 : 图标 ≈ 7 : 5）。 */
function IconTile({ item, large }: { item: SettingsSidebarTabItem; large: boolean }): JSX.Element {
	if (!item.iconBackgroundClass) return <span className={cn(item.icon, large ? "size-5" : "size-4", "shrink-0")} />;
	return (
		<span
			className={cn(
				"flex shrink-0 items-center justify-center text-white",
				large ? "size-7 rounded-lg" : "size-5 rounded-md",
				item.iconBackgroundClass,
			)}
		>
			<span className={cn(item.icon, large ? "size-5" : "size-3.5")} />
		</span>
	);
}

function ChildIcon({ item }: { item: SettingsSidebarChildItem }): JSX.Element {
	return (
		<span
			className={cn(
				"flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-white",
				settingsChildIconBackground(item.key),
			)}
		>
			{item.iconUrl ? (
				// 插件图片自带颜色，压成白色剪影才和其他白前景图标一致。
				<img src={item.iconUrl} alt="" className="h-3.5 w-3.5 object-contain brightness-0 invert" />
			) : (
				<span className={cn(item.icon, "h-3.5 w-3.5")} />
			)}
		</span>
	);
}

/**
 * 隐藏滚动条的纵向滚动容器，用顶部/底部渐变叠层提示还能往哪边滚。
 * 不在滚动容器自身挂 mask-image，避免 Chromium 每帧分配离屏蒙版合成面；
 * 仅在边缘状态变化时直接写 DOM data 属性，滚动过程零 React 重渲染。
 */
function useFadeEdges(): {
	ref: React.RefObject<HTMLElement | null>;
	topFadeRef: React.RefObject<HTMLDivElement | null>;
	bottomFadeRef: React.RefObject<HTMLDivElement | null>;
	sync: () => void;
} {
	const ref = useRef<HTMLElement | null>(null);
	const topFadeRef = useRef<HTMLDivElement | null>(null);
	const bottomFadeRef = useRef<HTMLDivElement | null>(null);

	const sync = useCallback(() => {
		const el = ref.current;
		if (!el) return;
		const top = el.scrollTop > 4 ? "true" : "false";
		const bottom = el.scrollHeight - el.scrollTop - el.clientHeight > 4 ? "true" : "false";
		if (topFadeRef.current && topFadeRef.current.dataset.visible !== top) {
			topFadeRef.current.dataset.visible = top;
		}
		if (bottomFadeRef.current && bottomFadeRef.current.dataset.visible !== bottom) {
			bottomFadeRef.current.dataset.visible = bottom;
		}
	}, []);

	// 展开/收起下级入口会改变内容高度，光靠 onScroll 追不上，连内容一起观察。
	useEffect(() => {
		const el = ref.current;
		if (!el) return;
		sync();
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(sync);
		observer.observe(el);
		for (const child of Array.from(el.children)) observer.observe(child);
		return () => observer.disconnect();
	}, [sync]);

	return { ref, topFadeRef, bottomFadeRef, sync };
}

export function SettingsSidebarView({
	activeTab,
	betaBadgeLabel,
	narrow,
	onSelectTab,
	onTabIntent,
	onSelectChild,
	activeChildKey,
	groups,
}: SettingsSidebarViewProps): JSX.Element {
	// 展开态不是独立状态，而是「当前停在这个标签里」的表现：选中即展开，切走即收起。
	// 深链直接进到某个下级入口时也一样——它所属的标签就是当前标签。
	const allItems = groups.flatMap((group) => group.items);
	const activeParentKey = activeChildKey
		? (allItems.find((item) => item.children?.some((child) => child.key === activeChildKey))?.key ?? null)
		: null;

	const { ref, topFadeRef, bottomFadeRef, sync } = useFadeEdges();
	// 就地展开的下级入口永远在这一列的最末（「更多选项」）：窗口不高时展开完还在可视区
	// 之外，看着像没展开。展开那一刻把导航滚到底，把刚展开的清单顶出来。
	const expandableParent = allItems.find(
		(item) => (item.children?.length ?? 0) > 0 && (activeTab === item.key || activeParentKey === item.key),
	);
	const expandedParentKey = narrow ? undefined : expandableParent?.key;

	useEffect(() => {
		if (!expandedParentKey) return;
		const el = ref.current;
		if (!el) return;
		const frame = requestAnimationFrame(() => {
			el.scrollTo?.({ top: el.scrollHeight, behavior: "smooth" });
		});
		return () => cancelAnimationFrame(frame);
	}, [expandedParentKey, ref]);

	return (
		// 窄态宽度 = 页头左内边距 12 + 返回/搜索按钮组 68 + 对称的 12：图标列中线正好对上按钮组中线，
		// 每行的底色也和按钮组等宽。页头内边距或按钮组改尺寸时这里要跟着改。
		<div className={cn("settings-sidebar-surface flex min-h-0 shrink-0 flex-col", narrow ? "w-[92px]" : "w-[200px]")}>
			{/* 侧栏不再顶一个「设置」大标题，只留一道拖拽条，入口贴着窗口控制按钮开始。 */}
			<div className="drag-region h-1 shrink-0" />
			<div className="relative flex min-h-0 flex-1 flex-col">
				<nav
					ref={ref}
					onScroll={sync}
					// no-scrollbar：全局 overlay 滚动条规则无 layer，Tailwind 的 hidden 压不过它。
					className={cn(
						"no-scrollbar flex min-h-0 flex-1 flex-col overflow-y-auto pb-8",
						narrow ? "px-3" : "px-2.5",
					)}
				>
				{groups.map((group, groupIndex) => (
					<div key={group.key} className="flex flex-col">
						{/* 窄侧栏读不下组标题，只靠分隔线分组；宽态没有标题的尾段（「更多选项」）只靠留白与上方组隔开。 */}
						{groupIndex > 0 &&
							(narrow ? (
								<div className="mx-1 my-1.5 border-t border-border/60" />
							) : !group.label ? (
								<div className="h-3" />
							) : null)}
						{!narrow && group.label && (
							<p className="px-2 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground/70">
								{group.label}
							</p>
						)}
						<div className="flex flex-col gap-px">
							{group.items.map((item) => {
								// 窄侧栏没有文字位置，展开的清单读不出来，此时只保留「点进页面」。
								const expandable = !narrow && (item.children?.length ?? 0) > 0;
								const expanded =
									expandable && (activeTab === item.key || activeParentKey === item.key);
								return (
									<div key={item.key} className="flex flex-col">
										<div
											className={cn(
												"flex items-center rounded-lg text-[13px] font-medium transition-colors",
												activeTab === item.key
													? "bg-accent text-foreground"
													: "text-foreground hover:bg-accent/50",
											)}
										>
											<button
												type="button"
												title={item.title}
												aria-expanded={expandable ? expanded : undefined}
												// 进页面与展开清单合成一个动作：点行即导航，清单跟着选中态展开。
												onClick={() => onSelectTab(item.key)}
												onFocus={() => onTabIntent?.(item.key)}
												onMouseEnter={() => onTabIntent?.(item.key)}
												className={cn(
													"flex min-w-0 flex-1 items-center rounded-lg outline-none focus-visible:bg-accent/50",
													narrow ? "justify-center px-0 py-1.5" : "gap-2.5 py-1 ps-2 pe-2.5",
												)}
											>
												<IconTile item={item} large={narrow} />
												{!narrow && (
													<span className="flex-1 truncate text-left">{item.label}</span>
												)}
												{!narrow && item.beta && (
													<span className="rounded-full border border-primary/40 px-1.5 py-px text-[9px] font-semibold uppercase leading-tight tracking-wide text-primary">
														{betaBadgeLabel}
													</span>
												)}
												{expandable && (
													<span
														aria-hidden
														className={cn(
															"icon-[solar--alt-arrow-down-linear] h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform duration-200",
															expanded && "rotate-180",
														)}
													/>
												)}
											</button>
										</div>
										{expanded && (
											// 缩进 15px：只够看出层级，不必与上级文字齐平。
											<div className="mt-1 flex flex-col gap-px ps-[15px]">
												{item.children?.map((child) => (
													<button
														key={child.key}
														type="button"
														title={child.title ?? child.label}
														aria-current={child.key === activeChildKey ? "page" : undefined}
														onClick={() => onSelectChild?.(child.key)}
														className={cn(
															"flex min-w-0 items-center gap-2.5 rounded-lg py-1 ps-2 pe-2.5 text-[12px] font-medium text-foreground outline-none transition-colors focus-visible:bg-accent/50",
															child.key === activeChildKey ? "bg-accent" : "hover:bg-accent/50",
														)}
													>
														<ChildIcon item={child} />
														<span className="min-w-0 flex-1 truncate text-left">{child.label}</span>
													</button>
												))}
											</div>
										)}
									</div>
								);
							})}
						</div>
					</div>
				))}
				</nav>
				<div
					ref={topFadeRef}
					aria-hidden="true"
					data-fade-edge="top"
					data-visible="false"
					className="pointer-events-none absolute inset-x-0 top-0 z-10 h-6 bg-gradient-to-b from-background to-transparent opacity-0 transition-opacity duration-150 data-[visible=true]:opacity-100"
				/>
				<div
					ref={bottomFadeRef}
					aria-hidden="true"
					data-fade-edge="bottom"
					data-visible="false"
					className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-6 bg-gradient-to-t from-background to-transparent opacity-0 transition-opacity duration-150 data-[visible=true]:opacity-100"
				/>
			</div>
		</div>
	);
}
