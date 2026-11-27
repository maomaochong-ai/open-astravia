import { useAtomValue, useSetAtom } from "jotai";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ButtonGroup, ButtonGroupItem } from "@astravia-org/ui/button-group";
import { chromeButtonGroupVariant } from "@astravia-org/theme-ui/shared";
import { Popover, PopoverContent, PopoverTrigger } from "@astravia-org/ui/popover";
import { cn, GLASS_PANEL_CLASS } from "@astravia-org/ui/utils";
import {
	createWorkspaceAtom,
	PRIMARY_WORKSPACE_ID,
	removeWorkspaceAtom,
	renameWorkspaceAtom,
	selectWorkspaceAtom,
	setWorkspaceIconAtom,
	workspaceStateAtom,
} from "@shared/workspace/workspace-atoms";
import { WORKSPACE_ICON_VALUES, workspaceIconClass, type WorkspaceIconKey } from "@shared/workspace/workspace-icons";

/**
 * 侧栏底部的工作空间切换器。
 *
 * 只用图标，名称交给 aria-label / title：侧栏底部只有一排位置，写文字要么被截断成一个字，
 * 要么把切换器挤成两行，反而认不出当前在哪一组（见 ADR-0193）。
 *
 * 主分组固定带 home 图标且不可删；右键（或长按）任意自定义分组打开管理面板，改名、换图标、
 * 删除都在那里——侧栏里插模态输入会打断「我想把这几件事分开看」的动作，所以管理面板贴在
 * 被点的图标上，而不是单独开一个页面。
 */
export function WorkspaceSwitcher(): JSX.Element {
	const { t } = useTranslation("project");
	const state = useAtomValue(workspaceStateAtom);
	const selectWorkspace = useSetAtom(selectWorkspaceAtom);
	const createWorkspace = useSetAtom(createWorkspaceAtom);
	const renameWorkspace = useSetAtom(renameWorkspaceAtom);
	const removeWorkspace = useSetAtom(removeWorkspaceAtom);
	const setWorkspaceIcon = useSetAtom(setWorkspaceIconAtom);

	const [menuFor, setMenuFor] = useState<string | null>(null);
	const [draftName, setDraftName] = useState("");

	// 主分组的名字可能是早年写进配置的中文；界面按语言环境重新取名，不拿持久化值当文案。
	const labelOf = (group: { id: string; name: string }): string =>
		group.id === PRIMARY_WORKSPACE_ID ? t("workspace.main") : group.name;

	const openMenu = (id: string, name: string): void => {
		setMenuFor(id);
		setDraftName(name);
	};

	const commitRename = (): void => {
		if (!menuFor) return;
		const next = draftName.trim();
		if (next.length > 0) renameWorkspace({ id: menuFor, name: next });
		setMenuFor(null);
	};

	return (
		<div className="flex min-w-0 flex-1 items-center" data-workspace-switcher>
			<div className="flex min-w-0 flex-1 items-center overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
				<ButtonGroup
					className="min-w-0"
					shape="pill"
					blur={false}
					variant={chromeButtonGroupVariant()}
					aria-label={t("workspace.switcherLabel")}
				>
					{state.groups.map((group) => {
						const active = group.id === state.activeId;
						const editable = group.id !== PRIMARY_WORKSPACE_ID;
						const item = (
							<ButtonGroupItem
								key={group.id}
								active={active}
								aria-pressed={active}
								aria-label={labelOf(group)}
								title={labelOf(group)}
								data-workspace-id={group.id}
								icon={
									<span aria-hidden="true" className={cn(workspaceIconClass(group.icon), "size-4 shrink-0")} />
								}
								onClick={() => selectWorkspace(group.id)}
								onContextMenu={(event) => {
									if (!editable) return;
									event.preventDefault();
									openMenu(group.id, group.name);
								}}
							/>
						);

						if (!editable) return item;

						return (
							<Popover
								key={group.id}
								open={menuFor === group.id}
								onOpenChange={(open) => {
									if (open) openMenu(group.id, group.name);
									else setMenuFor(null);
								}}
							>
								<PopoverTrigger asChild>{item}</PopoverTrigger>
								<PopoverContent
									side="top"
									align="start"
									sideOffset={6}
									className={cn("w-56 gap-2 rounded-xl p-2", GLASS_PANEL_CLASS)}
								>
									<label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
										{t("workspace.nameLabel")}
										<input
											value={draftName}
											onChange={(event) => setDraftName(event.target.value)}
											onKeyDown={(event) => {
												if (event.key === "Enter") commitRename();
												if (event.key === "Escape") setMenuFor(null);
											}}
											className="rounded-md border border-border/70 bg-background/60 px-2 py-1 text-[12px] text-foreground outline-none focus:border-primary/60"
										/>
									</label>
									<div className="grid grid-cols-6 gap-1">
										{WORKSPACE_ICON_VALUES.map((key: WorkspaceIconKey) => (
											<button
												key={key}
												type="button"
												aria-label={key}
												aria-pressed={key === group.icon}
												onClick={() => setWorkspaceIcon({ id: group.id, icon: key })}
												className={cn(
													"flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
													key === group.icon && "bg-accent text-foreground",
												)}
											>
												<span aria-hidden="true" className={cn(workspaceIconClass(key), "size-3.5")} />
											</button>
										))}
									</div>
									<div className="flex items-center gap-1">
										<button
											type="button"
											onClick={commitRename}
											className="flex-1 rounded-md bg-primary px-2 py-1 text-[11px] font-medium text-primary-foreground"
										>
											{t("workspace.save")}
										</button>
										<button
											type="button"
											onClick={() => {
												removeWorkspace(group.id);
												setMenuFor(null);
											}}
											className="flex-1 rounded-md px-2 py-1 text-[11px] font-medium text-destructive transition-colors hover:bg-destructive/10"
										>
											{t("workspace.remove")}
										</button>
									</div>
								</PopoverContent>
							</Popover>
						);
					})}
					<ButtonGroupItem
						aria-label={t("workspace.new")}
						title={t("workspace.new")}
						icon={<span aria-hidden="true" className="icon-[solar--add-linear] size-4" />}
						onClick={() => createWorkspace(t("workspace.defaultName"))}
					/>
				</ButtonGroup>
			</div>
		</div>
	);
}
