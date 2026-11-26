import { useAtomValue, useSetAtom } from "jotai";
import { useTranslation } from "react-i18next";
import { cn } from "@astravia-org/ui/utils";
import {
	createWorkspaceAtom,
	PRIMARY_WORKSPACE_ID,
	selectWorkspaceAtom,
	workspaceStateAtom,
} from "@shared/workspace/workspace-atoms";

/**
 * 侧栏顶部的分组切换器。
 *
 * 只做「换一组看」这一件事：当前分组高亮，点另一枚就切过去，最右侧一枚新建。
 * 分组为空时（只有主分组）仍显示主分组，否则用户看不到「我现在在哪一组」。
 *
 * 新建不弹输入框：先建一个默认名的分组并切过去，改名留给分组管理入口——
 * 在侧栏顶部插一个模态输入会打断「我想把这几件事分开看」的动作。
 */
export function WorkspaceSwitcher(): JSX.Element {
	const { t } = useTranslation("project");
	const state = useAtomValue(workspaceStateAtom);
	const selectWorkspace = useSetAtom(selectWorkspaceAtom);
	const createWorkspace = useSetAtom(createWorkspaceAtom);

	return (
		<div className="flex min-w-0 items-center gap-1 px-2 pb-1" data-workspace-switcher>
			<div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
				{state.groups.map((group) => {
					const active = group.id === state.activeId;
					return (
						<button
							key={group.id}
							type="button"
							aria-pressed={active}
							title={group.name}
							onClick={() => selectWorkspace(group.id)}
							className={cn(
								"shrink-0 rounded-full px-2 py-0.5 text-[11.5px] transition-colors",
								active
									? "bg-accent text-foreground"
									: "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
							)}
						>
							<span className="block max-w-[96px] truncate">{group.name}</span>
						</button>
					);
				})}
			</div>
			<button
				type="button"
				title={t("workspace.new")}
				aria-label={t("workspace.new")}
				onClick={() => createWorkspace(t("workspace.defaultName"))}
				className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
			>
				<span className="icon-[solar--add-linear] h-3.5 w-3.5" />
			</button>
			{state.activeId === PRIMARY_WORKSPACE_ID ? null : (
				<span aria-hidden="true" className="sr-only">
					{t("workspace.current", { name: state.groups.find((g) => g.id === state.activeId)?.name ?? "" })}
				</span>
			)}
		</div>
	);
}
