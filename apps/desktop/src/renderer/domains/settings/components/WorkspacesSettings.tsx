import { useAtomValue, useSetAtom } from "jotai";
import { useTranslation } from "react-i18next";
import { Button } from "@astravia-org/ui";
import { cn } from "@astravia-org/ui/utils";
import { PRIMARY_WORKSPACE_ID, workspaceStateAtom } from "@shared/workspace/workspace-atoms";
import { workspaceIconClass } from "@shared/workspace/workspace-icons";
import { WorkspaceEditorDialog } from "@domains/project/components/sidebar/WorkspaceEditorDialog";
import { useState } from "react";

/**
 * 设置 → 工作空间。
 *
 * 列出全部分组：主分组固定带房子图标且不可删，其余可改名、换图标、删除。删除只清归属，
 * 项目与会话本身不动（见 ADR-0192），所以这里不做「连带删除」确认流程——那样反而会让人
 * 以为点删除会丢会话。
 */
export function WorkspacesSettings(): JSX.Element {
	const { t } = useTranslation("settings");
	const state = useAtomValue(workspaceStateAtom);
	const [editor, setEditor] = useState<{ id?: string } | null>(null);

	return (
		<section className="grid gap-4" aria-labelledby="settings-workspaces">
			<header className="grid gap-1">
				<h2 id="settings-workspaces" className="text-[15px] font-medium text-foreground">
					{t("workspaces.settingsTitle")}
				</h2>
				<p className="text-[12px] leading-relaxed text-muted-foreground">{t("workspaces.settingsIntro")}</p>
			</header>
			<div className="grid gap-2">
				{state.groups.map((group) => {
					const primary = group.id === PRIMARY_WORKSPACE_ID;
					const label = primary ? t("workspaces.main") : group.name;
					return (
						<div
							key={group.id}
							className="flex items-center gap-3 rounded-xl border border-border/60 px-3 py-2"
							data-workspace-row={group.id}
						>
							<span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
								<span aria-hidden="true" className={cn(workspaceIconClass(group.icon), "size-4")} />
							</span>
							<span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">{label}</span>
							{primary ? (
								<span className="text-[12px] text-muted-foreground">{t("workspaces.builtin")}</span>
							) : (
								<Button variant="ghost" size="sm" onClick={() => setEditor({ id: group.id })}>
									{t("workspaces.edit")}
								</Button>
							)}
						</div>
					);
				})}
			</div>
			<Button variant="secondary" size="sm" className="justify-self-start" onClick={() => setEditor({})}>
				{t("workspaces.new")}
			</Button>
			{editor ? <WorkspaceEditorDialog target={editor} onClose={() => setEditor(null)} /> : null}
		</section>
	);
}
