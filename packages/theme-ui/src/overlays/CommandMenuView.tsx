import { useCallback, useEffect, useRef, type JSX, type RefObject } from "react";
import { CommandMenuRow } from "./CommandMenuRow";
import type { CommandMenuGroupView, CommandMenuViewLabels } from "./command-menu-types";
import { ButtonGroup, ButtonGroupItem } from "@astravia-org/ui/button-group";
import { detectKbdPlatform, resolveKbdKeys } from "../shared/kbd-keys";
import { Kbd } from "../shared/Kbd";
import { SplashPanel } from "./SplashPanel";

/**
 * 全局 Command Menu 的纯展示层：无状态、无数据获取，键盘导航由宿主的快捷键
 * scope 驱动（见 desktop `shared/shortcuts`），本组件只负责渲染与滚动跟随。
 *
 * 外壳（遮罩、入场动效、面板圆角与外投影、主题 surface 槽位）由 `SplashPanel` 提供，
 * 与「添加项目」「管理会话」等面板共用一份；这里只填头部搜索框、结果列表与底栏。
 */

/**
 * 命令面板底部浮动按钮组的底色：玻璃面板上需要一小块更亮更实的底，按钮才浮得起来。
 * 抽成常量是为了让「设置 → 启动器」里的缩影复用同一份样式，面板改版时预览自动跟上。
 */
export const COMMAND_MENU_FLOATING_GROUP_CLASS = [
	"pointer-events-auto",
	// 浅色：玻璃面板上需要一小块更亮更实的底，按钮才浮得起来。
	"bg-white/65 shadow-[inset_0_1px_0_rgb(255_255_255/0.95),0_0_0_1px_rgb(0_0_0/0.07),0_6px_18px_-6px_rgb(0_0_0/0.18)]",
	// 深色：白雾在深色玻璃上是一块脏斑，改成比面板稍亮的半透明前景叠层。
	"dark:bg-foreground/[0.1] dark:shadow-[inset_0_1px_0_rgb(255_255_255/0.14),0_0_0_1px_rgb(255_255_255/0.06),0_8px_24px_-8px_rgb(0_0_0/0.5)]",
].join(" ");

export interface CommandMenuViewProps {
	readonly open: boolean;
	readonly query: string;
	readonly groups: readonly CommandMenuGroupView[];
	readonly selectedId: string | null;
	readonly labels: CommandMenuViewLabels;
	/** 结果集因击键刚变化：抑制选中指示条的位移动画。 */
	readonly suppressSelectionAnimation: boolean;
	readonly inputRef?: RefObject<HTMLInputElement | null>;
	readonly onQueryChange: (value: string) => void;
	readonly onHoverItem: (id: string) => void;
	readonly onActivateItem: (id: string) => void;
	readonly onClose: () => void;
	/** 给了就在左下角显示「新会话」图标按钮。 */
	readonly onNewSession?: () => void;
	readonly newSessionShortcut?: string;
}

/** 悬停提示里的快捷键文字，例如 mac 上的「⌘N」、Windows 上的「Ctrl N」。 */
function formatKbdTitle(keys: string): string {
	const platform = detectKbdPlatform();
	return resolveKbdKeys(keys, platform).join(platform === "mac" ? "" : " ");
}

export function CommandMenuView({
	open,
	query,
	groups,
	selectedId,
	labels,
	suppressSelectionAnimation,
	inputRef,
	onQueryChange,
	onHoverItem,
	onActivateItem,
	onClose,
	onNewSession,
	newSessionShortcut,
}: CommandMenuViewProps): JSX.Element {
	const rowRefs = useRef(new Map<string, HTMLButtonElement>());

	const registerRef = useCallback((id: string, element: HTMLButtonElement | null) => {
		if (element) rowRefs.current.set(id, element);
		else rowRefs.current.delete(id);
	}, []);

	// 选中项滚动跟随。用 "nearest" 且不带 smooth：连续按方向键时平滑滚动会排队堆积。
	// 可选链到方法本身：jsdom 与部分老 webview 没有实现 scrollIntoView，不能让它把渲染打断。
	useEffect(() => {
		if (!open || !selectedId) return;
		rowRefs.current.get(selectedId)?.scrollIntoView?.({ block: "nearest" });
	}, [open, selectedId]);

	const hasResults = groups.some((group) => group.items.length > 0);
	const anyLoading = groups.some((group) => group.loading);

	const header = (
		<div className="relative flex h-12 shrink-0 items-center gap-2.5 px-3.5">
			<span aria-hidden="true" className="icon-[solar--magnifer-linear] size-4 shrink-0 text-muted-foreground" />
			<input
				ref={inputRef}
				type="text"
				role="combobox"
				aria-expanded={hasResults}
				aria-controls="command-menu-list"
				aria-activedescendant={selectedId ? `command-menu-item-${selectedId}` : undefined}
				aria-label={labels.title}
				autoComplete="off"
				spellCheck={false}
				value={query}
				placeholder={labels.placeholder}
				onChange={(event) => onQueryChange(event.target.value)}
				className="min-w-0 flex-1 bg-transparent text-[14px] text-foreground outline-none placeholder:text-muted-foreground/70"
			/>
			<span
				aria-hidden="true"
				className="command-menu-input-underline pointer-events-none absolute inset-x-3.5 bottom-0 h-px bg-border/70"
			/>
		</div>
	);

	/*
	 * 操作提示做成浮在列表底部的两组按钮（复用通用 ButtonGroup 的玻璃胶囊），既是提示也能点：
	 * 左边「新会话」（只有图标），右边「打开」作用于当前选中项、「关闭」等同 esc；左右对称。
	 * 上下选择只靠方向键，不占一个按钮。外层不接收指针，按钮之间的空隙仍能滚动 / 点到列表。
	 */
	const actions = (
		<div className="pointer-events-none absolute inset-x-2.5 bottom-2.5 z-10 flex items-center justify-between gap-2">
			{onNewSession ? (
				<ButtonGroup className={COMMAND_MENU_FLOATING_GROUP_CLASS}>
					<ButtonGroupItem
						onClick={onNewSession}
						aria-label={labels.newSession}
						title={newSessionShortcut ? `${labels.newSession} (${formatKbdTitle(newSessionShortcut)})` : labels.newSession}
						icon={<span aria-hidden="true" className="icon-[solar--pen-new-square-linear] size-4" />}
					/>
				</ButtonGroup>
			) : (
				<span />
			)}
			<ButtonGroup className={COMMAND_MENU_FLOATING_GROUP_CLASS} aria-label={labels.actionsLabel}>
				<ButtonGroupItem
					disabled={!selectedId}
					onClick={() => {
						if (selectedId) onActivateItem(selectedId);
					}}
					label={
						<span className="inline-flex items-center gap-2">
							{labels.hintSelect}
							<Kbd keys="enter" size="sm" variant="flat" />
						</span>
					}
				/>
				<ButtonGroupItem
					onClick={onClose}
					label={
						<span className="inline-flex items-center gap-2">
							{labels.hintClose}
							<Kbd keys="esc" size="sm" variant="flat" />
						</span>
					}
				/>
			</ButtonGroup>
		</div>
	);

	return (
		<SplashPanel open={open} onClose={onClose} label={labels.title} width="640px" header={header}>
			<div className="relative">
				<div
					id="command-menu-list"
					role="listbox"
					aria-label={labels.title}
					className="min-h-0 max-h-[min(460px,60vh)] overflow-y-auto overscroll-contain px-1.5 pt-1.5 pb-14 scroll-pt-10 scroll-pb-24 [mask-image:linear-gradient(to_bottom,black_calc(100%-56px),transparent)]"
				>
				{groups.map((group) => {
					if (group.items.length === 0 && !group.loading) return null;
					return (
						<div key={group.key} role="group" aria-label={group.label} className="mb-1 last:mb-0">
							<div className="px-2 pb-1 pt-1.5 text-[11px] font-medium text-muted-foreground/70">
								{group.label}
							</div>
							{group.items.map((item) => (
								<CommandMenuRow
									key={item.id}
									item={item}
									active={item.id === selectedId}
									suppressSelectionAnimation={suppressSelectionAnimation}
									onActivate={onActivateItem}
									onHover={onHoverItem}
									registerRef={registerRef}
								/>
							))}
							{group.loading && (
								<div aria-label={labels.loading} className="flex h-9 items-center gap-2.5 px-2.5">
									{/* 固定高度骨架：异步结果到达时不产生高度跳变。 */}
									<span className="size-4 shrink-0 animate-pulse rounded bg-muted" />
									<span className="h-3 w-40 animate-pulse rounded bg-muted" />
								</div>
							)}
							{group.overflowLabel && (
								<div className="px-2.5 pb-1 pt-0.5 text-[11px] text-muted-foreground/60">
									{group.overflowLabel}
								</div>
							)}
						</div>
					);
				})}

				{!hasResults && !anyLoading && (
					<div className="flex flex-col items-center gap-1 px-3 py-10 text-center">
						<span className="text-[13px] text-foreground">{labels.empty}</span>
						<span className="text-[11px] text-muted-foreground">{labels.emptyHint}</span>
					</div>
				)}
				</div>
				{actions}
			</div>
		</SplashPanel>
	);
}
