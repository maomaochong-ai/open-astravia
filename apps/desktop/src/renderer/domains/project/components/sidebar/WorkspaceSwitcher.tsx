import { useAtomValue, useSetAtom } from "jotai";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ButtonGroup, ButtonGroupItem } from "@astravia-org/ui/button-group";
import { Popover, PopoverContent, PopoverTrigger } from "@astravia-org/ui/popover";
import { cn, FLOATING_SURFACE_CLASS, FROSTED_SURFACE_CLASS } from "@astravia-org/ui/utils";
import { chromeButtonGroupVariant } from "@astravia-org/theme-ui/shared";
import {
	PRIMARY_WORKSPACE_ID,
	reorderWorkspaceAtom,
	selectWorkspaceAtom,
	workspaceStateAtom,
} from "@shared/workspace/workspace-atoms";
import { workspaceIconClass } from "@shared/workspace/workspace-icons";
import { WorkspaceEditorDialog } from "./WorkspaceEditorDialog";

/** 一格 32px（h-7 / w-8），组内边距左右各 2px。 */
const SLOT_WIDTH = 32;
const GROUP_PADDING = 4;
/** 拖拽载荷的类型名：只在本组件内使用，不会与别处的拖放互相干扰。 */
const WORKSPACE_DRAG_TYPE = "application/x-astravia-workspace";

/**
 * 侧栏底部的工作空间切换器。
 *
 * 与参照实现同形态：一排固定宽度的图标格，**不为多出来的分组加横向滚动条**——按可用宽度算出
 * 能摆几格，摆不下的收进末尾「更多」浮层；末格在放得下时是「新建」，放不下时是「更多」。
 * 图标之间不画分隔线（ghost 按钮组本身就没有容器底与竖线），名称只出现在 aria-label / title。
 *
 * 新建与编辑都走 `WorkspaceEditorDialog`：点「新建」不会立刻凭空多出一个分组。
 */
export function WorkspaceSwitcher(): JSX.Element {
	const { t } = useTranslation("project");
	const state = useAtomValue(workspaceStateAtom);
	const selectWorkspace = useSetAtom(selectWorkspaceAtom);
	const reorderWorkspaces = useSetAtom(reorderWorkspaceAtom);

	const row = useRef<HTMLDivElement>(null);
	// 默认 4 格：与参照实现一致，也让首次渲染（尚未测量）不会把所有分组都藏进「更多」。
	const [slots, setSlots] = useState(4);
	const [moreOpen, setMoreOpen] = useState(false);
	const [editor, setEditor] = useState<{ id?: string } | null>(null);

	useEffect(() => {
		const element = row.current;
		if (!element || typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(([entry]) => {
			// 用 clientWidth 而不是 contentRect：这里要的是「能放几格」，与内边距无关。
			const width = entry?.contentRect.width ?? element.clientWidth;
			setSlots(Math.max(2, Math.floor((width - GROUP_PADDING) / SLOT_WIDTH)));
		});
		observer.observe(element);
		return () => observer.disconnect();
	}, []);

	// 主分组恒占一格；自定义分组摆在它右边。末格留给「新建」或「更多」，所以可直显的只剩 slots - 2。
	const room = Math.max(0, slots - 2);
	const overflow = state.groups.length - 1 > room;
	const custom = state.groups.filter((group) => group.id !== PRIMARY_WORKSPACE_ID);
	const direct = overflow ? custom.slice(0, room) : custom;
	const hidden = overflow ? custom.slice(room) : [];
	const hiddenSelected = hidden.some((group) => group.id === state.activeId);
	const primary = state.groups[0];

	// 主分组的名字可能是早年写进配置的中文；界面按语言环境重新取名，不拿持久化值当文案。
	const labelOf = (group: { id: string; name: string }): string =>
		group.id === PRIMARY_WORKSPACE_ID ? t("workspace.main") : group.name;

	const glyph = (icon: Parameters<typeof workspaceIconClass>[0]): JSX.Element => (
		<span aria-hidden="true" className={cn(workspaceIconClass(icon), "size-4 shrink-0")} />
	);

	return (
		<div ref={row} className="flex min-w-0 flex-1 items-center" data-workspace-switcher>
			<ButtonGroup blur={false} variant={chromeButtonGroupVariant()} aria-label={t("workspace.switcherLabel")}>
				<ButtonGroupItem
					active={primary ? state.activeId === primary.id : false}
					aria-pressed={primary ? state.activeId === primary.id : false}
					aria-label={primary ? labelOf(primary) : t("workspace.main")}
					title={primary ? labelOf(primary) : t("workspace.main")}
					icon={glyph(primary?.icon ?? "home")}
					onClick={() => primary && selectWorkspace(primary.id)}
				/>
				{direct.map((group) => (
					<ButtonGroupItem
						key={group.id}
						active={group.id === state.activeId}
						aria-pressed={group.id === state.activeId}
						aria-label={labelOf(group)}
						title={labelOf(group)}
						data-workspace-id={group.id}
						icon={glyph(group.icon)}
						onClick={() => selectWorkspace(group.id)}
						onDoubleClick={() => setEditor({ id: group.id })}
						// 拖到另一格上就换位置：只改显示顺序，归属跟着分组 id 走，不会串。
						draggable
						onDragStart={(event) => event.dataTransfer.setData(WORKSPACE_DRAG_TYPE, group.id)}
						onDragOver={(event) => event.preventDefault()}
						onDrop={(event) => {
							event.preventDefault();
							const sourceId = event.dataTransfer.getData(WORKSPACE_DRAG_TYPE);
							if (sourceId) reorderWorkspaces({ sourceId, targetId: group.id });
						}}
						onContextMenu={(event) => {
							event.preventDefault();
							setEditor({ id: group.id });
						}}
					/>
				))}
				{overflow ? (
					<Popover open={moreOpen} onOpenChange={setMoreOpen}>
						<PopoverTrigger asChild>
							<ButtonGroupItem
								active={hiddenSelected}
								aria-pressed={hiddenSelected}
								aria-label={t("workspace.more")}
								title={t("workspace.more")}
								icon={<span aria-hidden="true" className="icon-[solar--menu-dots-linear] size-4" />}
							/>
						</PopoverTrigger>
						<PopoverContent
							side="top"
							align="start"
							sideOffset={6}
							className={cn("w-56 gap-1 p-1", FLOATING_SURFACE_CLASS, FROSTED_SURFACE_CLASS)}
						>
							{hidden.map((group) => (
								<button
									key={group.id}
									type="button"
									aria-label={labelOf(group)}
									className={cn(
										"flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] font-medium transition-colors hover:bg-accent",
										group.id === state.activeId && "bg-accent",
									)}
									onClick={() => {
										setMoreOpen(false);
										selectWorkspace(group.id);
									}}
								>
									{glyph(group.icon)}
									<span className="truncate">{labelOf(group)}</span>
								</button>
							))}
							<button
								type="button"
								className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
								onClick={() => {
									setMoreOpen(false);
									setEditor({});
								}}
							>
								<span aria-hidden="true" className="icon-[solar--add-linear] size-4 shrink-0" />
								{t("workspace.new")}
							</button>
						</PopoverContent>
					</Popover>
				) : (
					<ButtonGroupItem
						aria-label={t("workspace.new")}
						title={t("workspace.new")}
						icon={<span aria-hidden="true" className="icon-[solar--add-linear] size-4" />}
						onClick={() => setEditor({})}
					/>
				)}
			</ButtonGroup>
			{editor ? <WorkspaceEditorDialog target={editor} onClose={() => setEditor(null)} /> : null}
		</div>
	);
}
