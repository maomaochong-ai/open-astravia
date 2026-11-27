import { useAtomValue, useSetAtom } from "jotai";
import { useTranslation } from "react-i18next";
import { ButtonGroup, ButtonGroupItem } from "@astravia-org/ui/button-group";
import { cn } from "@astravia-org/ui/utils";
import {
	createWorkspaceAtom,
	PRIMARY_WORKSPACE_ID,
	selectWorkspaceAtom,
	workspaceStateAtom,
} from "@shared/workspace/workspace-atoms";
import { workspaceIconClass } from "@shared/workspace/workspace-icons";

/**
 * 侧栏底部的工作空间切换器。
 *
 * 只用图标，名称交给 aria-label / title：侧栏底部只有一排位置，写文字要么被截断成一个字，
 * 要么把切换器挤成两行，反而认不出当前在哪一组（见 ADR-0193）。
 *
 * 主分组固定带 home 图标且不可删；新建沿用「先建默认名并切过去」的交互，
 * 在侧栏里插模态输入会打断「我想把这几件事分开看」的动作。
 */
export function WorkspaceSwitcher(): JSX.Element {
	const { t } = useTranslation("project");
	const state = useAtomValue(workspaceStateAtom);
	// 主分组的名字可能是早年写进配置的中文；界面按语言环境重新取名，不拿持久化值当文案。
	const labelOf = (group: { id: string; name: string }): string =>
		group.id === PRIMARY_WORKSPACE_ID ? t("workspace.main") : group.name;
	const selectWorkspace = useSetAtom(selectWorkspaceAtom);
	const createWorkspace = useSetAtom(createWorkspaceAtom);

	return (
		<div className="flex min-w-0 flex-1 items-center" data-workspace-switcher>
			<ButtonGroup className="min-w-0" shape="pill" aria-label={t("workspace.switcherLabel")}>
				{state.groups.map((group) => {
					const active = group.id === state.activeId;
					return (
						<ButtonGroupItem
							key={group.id}
							active={active}
							aria-pressed={active}
							aria-label={labelOf(group)}
							title={labelOf(group)}
							draggable={group.id !== PRIMARY_WORKSPACE_ID}
							data-workspace-id={group.id}
							icon={<span aria-hidden="true" className={cn(workspaceIconClass(group.icon), "size-4 shrink-0")} />}
							onClick={() => selectWorkspace(group.id)}
						/>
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
	);
}
