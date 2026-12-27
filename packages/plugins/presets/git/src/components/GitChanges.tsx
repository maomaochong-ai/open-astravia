import { preloadHighlighter } from "@pierre/diffs";
import { useTranslation } from "@astravia-org/plugin-sdk";
import { Button } from "@astravia-org/ui";
import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listRows, sortForList } from "../git/fileTree";
import { workingFileVersions } from "../git/fileVersions";
import { countChanges } from "../git/parseStatus";
import type { FileLineCounts } from "../git/run";
import { fileDiff, fileLineCounts, lineCountKey } from "../git/run";
import { resizePanel } from "../git/runtime";
import type { ChangeEntry, ChangeSection, StatusGroups } from "../git/types";
import type { MenuPoint } from "./ChangeMenu";
import { FloatingChangeMenu } from "./ChangeMenu";
import { ChangeSectionList, SECTION_MIN_HEIGHT } from "./ChangeSectionList";
import { CleanState } from "./CleanState";
import { CommitBox } from "./CommitBox";
import { ConfirmDialog } from "./ConfirmDialog";
import { DiffSection } from "./DiffSection";
import { DiffStack } from "./DiffStack";
import { DiffStat } from "./DiffStat";
import { CheckIcon, StageIcon, UndoIcon, UnstageIcon } from "./icons";
import { LineCounts } from "./LineCounts";
import { ListModeButton } from "./ListModeButton";
import { SplitHandle } from "./SplitHandle";
import { StatusBadge } from "./StatusBadge";
import { SummaryBar } from "./SummaryBar";
import { useChangeActions } from "./useChangeActions";
import type { DiffStyle } from "./useDiffStyle";
import { useDiffStyle } from "./useDiffStyle";
import { useElementWidth } from "./useElementWidth";
import { useListMode } from "./useListMode";
import { usePatch } from "./usePatch";

// 容器宽于此值时显示右侧 diff 区；窄于此值只显示文件列表（拖窄自动收起 diff）。
// 阈值要留得住「列表 + 一屏能读的 diff」，否则一拉宽就挤出一条读不了的窄 diff。
const DIFF_MIN_WIDTH = 560;
const LIST_DEFAULT_WIDTH = 264;
const LIST_MIN_WIDTH = 180;
// diff 展开时给右侧 diff 保留的最小宽度，限制文件列最大宽度。
const DIFF_RESERVED_WIDTH = 260;

/** Files listed by name in the discard confirmation before it says "and N more". */
const DISCARD_PREVIEW = 5;

const NO_COLLAPSED: ReadonlySet<string> = new Set();
/** A section starts at most this many times as tall as the shortest one, so a few staged files stay in view next to many changes. */
const MAX_SECTION_RATIO = 3;

/** Render order of the sections: conflicts first, they block committing. */
const SECTION_ORDER: readonly ChangeSection[] = ["conflict", "staged", "unstaged"];

/** Selection is confined to one section at a time (see {@link ChangeSectionList}). */
interface Selection {
	section: ChangeSection;
	paths: readonly string[];
}

/** One changed file as a section of the diff stack. */
interface StackItem {
	key: string;
	section: ChangeSection;
	entry: ChangeEntry;
}

/** Ready-state body: every changed file on the left, all their diffs in one scroll area on the right. */
export function GitChanges({ root, groups, onOpenGraph }: { root: string; groups: StatusGroups; onOpenGraph: () => void }): JSX.Element {
	const { t } = useTranslation();
	const [measureRef, containerWidth] = useElementWidth();
	const [activeKey, setActiveKey] = useState<string | null>(null);
	const [focusToken, setFocusToken] = useState(0);
	const [diffStyle, toggleDiffStyle] = useDiffStyle();
	const [listMode, toggleListMode] = useListMode();
	const [selection, setSelection] = useState<Selection>({ section: "unstaged", paths: [] });
	const [collapsed, setCollapsed] = useState<Record<ChangeSection, boolean>>({
		conflict: false,
		staged: false,
		unstaged: false,
	});
	const [listWidth, setListWidth] = useState(LIST_DEFAULT_WIDTH);
	const actions = useChangeActions(root, groups);

	// 预热 diff 高亮器：共享高亮器是会话级单例，首个 diff 渲染时若主题尚未挂载，
	// 渲染器会跳过同步渲染返回空白，须切换文件才恢复。文件列表出现即提前挂载明暗
	// 两套主题，让首个 diff 直接同步渲染（重复调用因单例守卫而无副作用）。
	useEffect(() => {
		void preloadHighlighter({ themes: ["dark-plus", "light-plus"], langs: ["text"] });
	}, []);

	const wide = containerWidth >= DIFF_MIN_WIDTH;
	const total = countChanges(groups);

	const items = useMemo<StackItem[]>(
		() =>
			SECTION_ORDER.flatMap((section) =>
				// 与左侧列表同一个顺序，滚动时高亮才会逐行往下走。
				sortForList(groups[section], listMode).map((entry) => ({ key: lineCountKey(section, entry.path), section, entry })),
			),
		[groups, listMode],
	);
	// 选中的文件被移除（提交、撤销后刷新）时回落到第一个；文件在暂存/未暂存间搬动时
	// 同一个文件换了分区，仍跟过去，而不是把 diff 甩回第一个。
	const active = (() => {
		if (!activeKey) return items[0] ?? null;
		const exact = items.find((item) => item.key === activeKey);
		if (exact) return exact;
		const path = activeKey.slice(activeKey.indexOf(":") + 1);
		return items.find((item) => item.entry.path === path) ?? items[0] ?? null;
	})();

	const [lineCounts, setLineCounts] = useState<ReadonlyMap<string, FileLineCounts>>(new Map());
	useEffect(() => {
		// 每次刷新 groups 都是新对象，行数跟着重算。
		if (countChanges(groups) === 0) return;
		let alive = true;
		void fileLineCounts(root)
			.then((counts) => alive && setLineCounts(counts))
			.catch(() => {});
		return () => {
			alive = false;
		};
	}, [root, groups]);

	const renderMeta = (section: ChangeSection, entry: ChangeEntry): JSX.Element => {
		const counts = lineCounts.get(lineCountKey(section, entry.path));
		return (
			<>
				{counts && <LineCounts {...counts} />}
				<StatusBadge code={entry.code} />
			</>
		);
	};

	// 选中变化：只保留一个分区的多选，并把「刚进入选中的那个文件」作为 diff 的对象。
	// 窄屏点文件时把面板拉到最大并打开 diff（仿文件面板）。
	const handleSelection = useCallback(
		(section: ChangeSection, paths: string[], added: string | null) => {
			setSelection({ section, paths });
			if (added) {
				setActiveKey(lineCountKey(section, added));
				setFocusToken((n) => n + 1);
				if (!wide) resizePanel("max");
			}
		},
		[wide],
	);

	/**
	 * 分区间的高度权重。
	 *
	 * 未拖动时按行数分配（最多差 MAX_SECTION_RATIO 倍，小分区不会挤成一条），一旦用户拖动就冻结成权重：
	 * 高度 = 权重 / 总权重 × 可用高度，所以容器变高变矮时比例仍然成立，不会把
	 * 最后一个分区顶出可视区。分区增删（例如提交后暂存区清空）时回到默认比例，
	 * 免得上一次的比例套在完全不同的内容上。
	 */
	const sectionsBodyRef = useRef<HTMLDivElement | null>(null);
	const [weights, setWeights] = useState<Partial<Record<ChangeSection, number>>>({});
	const weightsRef = useRef(weights);
	weightsRef.current = weights;
	// 一次拖拽会话内的换算基准：可用高度与权重总和。
	const dragScaleRef = useRef<{ available: number; total: number } | null>(null);

	const filled = SECTION_ORDER.filter((section) => groups[section].length > 0);
	const visibleSections = filled.filter((section) => !collapsed[section]);
	const visibleKey = visibleSections.join(",");
	const defaultWeights = useMemo(() => {
		const rows = SECTION_ORDER.map((section) => [section, listRows(groups[section], listMode, NO_COLLAPSED).length] as const);
		const least = Math.min(...rows.map(([, count]) => count || Number.POSITIVE_INFINITY));
		return Object.fromEntries(rows.map(([section, count]) => [section, Math.min(count, least * MAX_SECTION_RATIO)])) as Record<ChangeSection, number>;
	}, [groups, listMode]);

	// 可见分区集合变化时回到默认比例。
	useEffect(() => {
		setWeights({});
		weightsRef.current = {};
	}, [visibleKey]);

	const beginSectionResize = useCallback(() => {
		const el = sectionsBodyRef.current;
		if (!el) return;
		const seeded: Partial<Record<ChangeSection, number>> = {};
		let total = 0;
		for (const section of visibleSections) {
			const weight = weightsRef.current[section] ?? defaultWeights[section];
			seeded[section] = weight;
			total += weight;
		}
		if (total <= 0) return;
		setWeights(seeded);
		weightsRef.current = seeded;
		dragScaleRef.current = { available: el.clientHeight, total };
	}, [visibleSections, defaultWeights]);

	const resizeSections = useCallback(
		(above: ChangeSection, below: ChangeSection, deltaY: number) => {
			const scale = dragScaleRef.current;
			if (!scale || scale.available <= 0) return;
			const pxPerWeight = scale.available / scale.total;
			const minWeight = SECTION_MIN_HEIGHT / pxPerWeight;
			const current = weightsRef.current;
			const aboveWeight = current[above] ?? 0;
			const belowWeight = current[below] ?? 0;
			// 两边都不许被拖到小于最小可用高度，超出部分直接丢弃（继续拖不会累积）。
			let dw = deltaY / pxPerWeight;
			dw = Math.min(dw, belowWeight - minWeight);
			dw = Math.max(dw, minWeight - aboveWeight);
			if (dw === 0) return;
			const next = { ...current, [above]: aboveWeight + dw, [below]: belowWeight - dw };
			weightsRef.current = next;
			setWeights(next);
		},
		[],
	);

	const onSplitDrag = useCallback(
		(deltaX: number) => {
			setListWidth((w) => {
				const max = Math.max(LIST_MIN_WIDTH, containerWidth - DIFF_RESERVED_WIDTH);
				return Math.max(LIST_MIN_WIDTH, Math.min(max, w + deltaX));
			});
		},
		[containerWidth],
	);

	const sectionTitles = useMemo<Record<ChangeSection, string>>(
		() => ({
			conflict: t("section.conflict"),
			staged: t("section.staged"),
			unstaged: t("section.unstaged"),
		}),
		[t],
	);

	// 两种视图共用同一个浮层菜单：它 portal 到 body 并做视口夹取，不会被列容器裁掉。
	const renderSectionMenu = useCallback(
		(section: ChangeSection, paths: string[], close: () => void, point?: MenuPoint): JSX.Element => (
			<FloatingChangeMenu x={point?.x ?? 0} y={point?.y ?? 0} target={{ section, paths }} handlers={actions.handlers} onClose={close} />
		),
		[actions.handlers],
	);

	const actionButton = (label: string, icon: JSX.Element, onClick: () => void): JSX.Element => (
		<Button
			key={label}
			type="button"
			variant="ghost"
			size="icon-xs"
			title={label}
			aria-label={label}
			disabled={actions.busy}
			onClick={onClick}
			className="text-muted-foreground hover:text-foreground"
		>
			{icon}
		</Button>
	);

	/** Buttons on a section title, for everything in the section. */
	const renderSectionActions = (section: ChangeSection): ReactNode => {
		if (section === "staged") return actionButton(t("action.unstageAll"), <UnstageIcon className="size-4" />, actions.unstageAllFiles);
		if (section === "conflict") return null;
		return [
			actionButton(t("action.discardAll"), <UndoIcon className="size-4" />, actions.discardAllFiles),
			actionButton(t("action.stageAll"), <StageIcon className="size-4" />, actions.stageAllFiles),
		];
	};

	/** The same on one file or directory row. */
	const renderRowActions = (section: ChangeSection, paths: string[]): ReactNode => {
		const target = { section, paths };
		const { onStage, onUnstage, onDiscard, onResolve } = actions.handlers;
		if (section === "staged") return actionButton(t("menu.unstage"), <UnstageIcon className="size-3.5" />, () => onUnstage(target));
		if (section === "conflict") return actionButton(t("menu.markResolved"), <CheckIcon className="size-3.5" />, () => onResolve(target, "staged"));
		return [
			actionButton(t("menu.discard"), <UndoIcon className="size-3.5" />, () => onDiscard(target)),
			actionButton(t("menu.stage"), <StageIcon className="size-3.5" />, () => onStage(target)),
		];
	};

	const discardCount = actions.pendingDiscard ? actions.pendingDiscard.tracked.length + actions.pendingDiscard.untracked.length : 0;

	return (
		<div className="flex min-h-0 flex-1 flex-col">
			{total === 0 ? (
				<CleanState root={root} onOpenGraph={onOpenGraph} />
			) : (
				<div ref={measureRef} className="flex min-h-0 flex-1 overflow-hidden">
					<div
						className={
							wide
								? "relative flex min-h-0 shrink-0 flex-col overflow-hidden"
								: "flex min-h-0 flex-1 flex-col overflow-hidden"
						}
						style={wide ? { width: listWidth } : undefined}
					>
						<CommitBox root={root} groups={groups} />
						<SummaryBar
							label={t("list.files", { count: total })}
							counts={<DiffStat root={root} />}
							action={<ListModeButton mode={listMode} onToggle={toggleListMode} />}
						/>
						{/* 分区自己吃满剩余高度并各自内部滚动，外层不再整体滚动。 */}
						<div ref={sectionsBodyRef} className="flex min-h-0 flex-1 flex-col overflow-hidden">
							{SECTION_ORDER.map((section) => {
								// 只有下面确实还有展开的分区时才给手柄（空分区与折叠分区都不参与分配）。
								const visibleIndex = visibleSections.indexOf(section);
								const resizableBelow = visibleIndex < 0 ? undefined : visibleSections[visibleIndex + 1];
								return (
									<ChangeSectionList
										key={section}
										title={sectionTitles[section]}
										entries={groups[section]}
										mode={listMode}
										collapsed={collapsed[section]}
										onToggleCollapsed={() => setCollapsed((prev) => ({ ...prev, [section]: !prev[section] }))}
										selectedPaths={selection.section === section ? selection.paths : []}
										activePath={wide && active?.section === section ? active.entry.path : null}
										renderMeta={(entry) => renderMeta(section, entry)}
										renderActions={(paths) => renderRowActions(section, paths)}
										onSelectionChange={(paths, added) => handleSelection(section, paths, added)}
										renderMenu={(paths, close, point) => renderSectionMenu(section, paths, close, point)}
										actions={renderSectionActions(section)}
										tone={section === "conflict" ? "danger" : undefined}
										weight={weights[section] ?? defaultWeights[section]}
										onResizeStart={beginSectionResize}
										onResize={resizableBelow ? (deltaY) => resizeSections(section, resizableBelow, deltaY) : undefined}
										resizeTitle={resizableBelow ? t("section.resize") : undefined}
									/>
								);
							})}
						</div>
						{wide && <SplitHandle onDrag={onSplitDrag} />}
					</div>
					{wide && (
						<div className="flex min-w-0 flex-1 flex-col">
							<DiffStack
								items={items}
								activeKey={active?.key ?? null}
								focusToken={focusToken}
								onActiveChange={setActiveKey}
								renderItem={(item, state) => (
									<WorkingDiff root={root} item={item} {...state} diffStyle={diffStyle} onToggleDiffStyle={toggleDiffStyle} />
								)}
							/>
						</div>
					)}
				</div>
			)}

			<ConfirmDialog
				open={actions.pendingDiscard !== null}
				destructive
				title={t("discard.title", { count: discardCount })}
				description={t("discard.description")}
				detail={
					actions.pendingDiscard && (
						<ul className="max-h-32 overflow-y-auto rounded border border-border bg-muted/40 px-2 py-1 text-[11px] text-muted-foreground">
							{[...actions.pendingDiscard.tracked, ...actions.pendingDiscard.untracked].slice(0, DISCARD_PREVIEW).map((path) => (
								<li key={path} className="truncate">
									{path}
								</li>
							))}
							{discardCount > DISCARD_PREVIEW && <li className="italic">{t("discard.more", { count: discardCount - DISCARD_PREVIEW })}</li>}
						</ul>
					)
				}
				confirmLabel={t("discard.confirm")}
				onConfirm={actions.confirmDiscard}
				onCancel={actions.cancelDiscard}
			/>
		</div>
	);
}

/** A working change's diff, loaded when it comes near the viewport and again after each refresh. */
function WorkingDiff({
	root,
	item: { entry, section },
	active,
	near,
	diffStyle,
	onToggleDiffStyle,
}: {
	root: string;
	item: StackItem;
	active: boolean;
	near: boolean;
	diffStyle: DiffStyle;
	onToggleDiffStyle: () => void;
}): JSX.Element {
	const load = useCallback(() => fileDiff(root, entry, section), [root, entry, section]);
	const state = usePatch(load, active || near);
	const binaryVersions = useMemo(() => workingFileVersions(root, entry, section), [root, entry, section]);
	return (
		<DiffSection
			path={entry.path}
			origPath={entry.origPath}
			active={active}
			state={state}
			diffStyle={diffStyle}
			onToggleDiffStyle={onToggleDiffStyle}
			binaryVersions={binaryVersions}
		/>
	);
}
