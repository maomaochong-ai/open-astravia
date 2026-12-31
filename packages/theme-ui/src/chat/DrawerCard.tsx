import { type JSX, type ReactNode, useRef, useState } from "react";
import { ThemeSurface } from "../appearance/ThemeSurface";

export interface DrawerTab {
	id: string;
	label: string;
	/** Tailwind bg color class for the dot, e.g. "bg-emerald-400" */
	color: string;
	/** Extra description shown next to the label, e.g. "1/4 xxx..." */
	desc?: string;
	/** Whether the dot should pulse (e.g. has in_progress items) */
	pulsing?: boolean;
	/** Content rendered when this tab is expanded */
	content: ReactNode;
}

export interface DrawerCardProps {
	tabs: DrawerTab[];
	/** Controlled active tab id. null = collapsed. */
	activeTabId?: string | null;
	/** Called when active tab changes (click to expand/collapse). */
	onActiveTabChange?: (tabId: string | null) => void;
	className?: string;
	classNames?: {
		root?: string;
		panel?: string;
		content?: string;
		tabBar?: string;
		tab?: string;
		body?: string;
	};
}

const EASE = "ease-[cubic-bezier(0.22,0.61,0.36,1)]";

/**
 * Floating drawer that sits above the input card.
 * Absolutely positioned, narrower than parent, centered.
 * Renders nothing when tabs array is empty.
 *
 * 动画全部是 CSS 过渡，不走 motion：motion 的 `height: auto` 每帧回主线程写内联高度，
 * 点开那一帧又要同步挂载整张队列列表，两者叠在一起就是展开时的那一顿。
 * 抽屉绝对定位、不挤压消息列表，展开时的 `grid-template-rows` 过渡只重排抽屉自己几行。
 *
 * 正文挂过一次就留在树上，收起只切到 0fr 并 `inert`：重开不再重挂子树，
 * 收起也不必等动画结束再卸载。
 */
export function DrawerCard({
	tabs,
	activeTabId: controlledId,
	onActiveTabChange,
	className,
	classNames,
}: DrawerCardProps): JSX.Element | null {
	const [internalId, setInternalId] = useState<string | null>(null);
	const lastShownIdRef = useRef<string | null>(null);

	const isControlled = controlledId !== undefined;
	const activeId = isControlled ? controlledId : internalId;
	const setActiveId = isControlled
		? (id: string | null) => onActiveTabChange?.(id)
		: setInternalId;

	if (tabs.length === 0) return null;

	const activeTab = tabs.find((t) => t.id === activeId);
	if (activeTab) lastShownIdRef.current = activeTab.id;
	// 收起过程中正文还要留着往回收，所以沿用最后展开的那个标签。
	const shownTab = activeTab ?? tabs.find((t) => t.id === lastShownIdRef.current);
	const expanded = activeTab !== undefined;

	function handleTabClick(tabId: string): void {
		setActiveId(activeId === tabId ? null : tabId);
	}

	return (
		<div
			data-drawer-card=""
			className={[
				"absolute bottom-full left-1/2 z-10 w-[92%] -translate-x-1/2 overflow-visible",
				className,
				classNames?.root,
			]
				.filter(Boolean)
				.join(" ")}
		>
			<div
				className={[
					"relative overflow-visible rounded-t-2xl border-x border-t border-border bg-card/95 backdrop-blur",
					"transition-[opacity,translate] duration-[220ms] starting:translate-y-2.5 starting:opacity-0 motion-reduce:transition-none",
					EASE,
					classNames?.panel,
				]
					.filter(Boolean)
					.join(" ")}
			>
				<ThemeSurface slot="chat.inputDrawer" />
				<div className={["relative z-10 overflow-hidden rounded-[inherit]", classNames?.content].filter(Boolean).join(" ")}>
					<div className={["flex items-center gap-0.5 px-2.5 py-1.5", classNames?.tabBar].filter(Boolean).join(" ")}>
						{tabs.map((tab, i) => {
							const isActive = activeId === tab.id;
							return (
								<div key={tab.id} className="flex items-center">
									{i > 0 && <span className="mx-1.5 h-3 w-px bg-border/70" />}
									<button
										type="button"
										onClick={() => handleTabClick(tab.id)}
										aria-expanded={isActive}
										className={[
											"relative flex items-center gap-1.5 rounded-md px-2 py-1 text-xs",
											"transition-[color,background-color,translate,scale] duration-150 ease-out hover:-translate-y-px active:scale-[0.97] motion-reduce:transition-none",
											isActive
												? "bg-muted/60 text-foreground"
												: "text-muted-foreground hover:bg-muted/40",
											classNames?.tab,
										]
											.filter(Boolean)
											.join(" ")}
									>
										<span className="relative flex h-2 w-2 shrink-0 items-center justify-center">
											{/* 光晕的循环动画由宿主按类名统一挂载（DESIGN.md 5.4），这里只写静止态。 */}
											{tab.pulsing && (
												<span className={`activity-dot-halo absolute inset-0 rounded-full ${tab.color}`} />
											)}
											<span className={`relative h-2 w-2 rounded-full ${tab.color}`} />
										</span>
										<span className="font-medium">{tab.label}</span>
										{tab.desc && <span className="max-w-[180px] truncate text-muted-foreground/60">{tab.desc}</span>}
									</button>
								</div>
							);
						})}
					</div>

					<div
						className={[
							"grid transition-[grid-template-rows,opacity] duration-[220ms] motion-reduce:transition-none",
							EASE,
							expanded ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
						].join(" ")}
						{...(expanded ? {} : { inert: true, "aria-hidden": true })}
					>
						<div className="min-h-0 overflow-hidden">
							{shownTab ? (
								<div key={shownTab.id} className={["px-1.5 pb-1.5", classNames?.body].filter(Boolean).join(" ")}>
									{shownTab.content}
								</div>
							) : null}
						</div>
					</div>
				</div>
			</div>
		</div>
	);
}
