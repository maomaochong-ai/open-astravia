import { useAtomValue, useSetAtom } from "jotai";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@astravia-org/ui";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@astravia-org/ui/dialog";
import { Input } from "@astravia-org/ui/input";
import { cn } from "@astravia-org/ui/utils";
import {
	createWorkspaceAtom,
	removeWorkspaceAtom,
	renameWorkspaceAtom,
	setWorkspaceIconAtom,
	workspaceStateAtom,
} from "@shared/workspace/workspace-atoms";
import {
	WORKSPACE_ICON_VALUES,
	type WorkspaceIconKey,
	workspaceIconClass,
} from "@shared/workspace/workspace-icons";

export interface WorkspaceEditorTarget {
	/** 要编辑的分组 id；不传表示新建。 */
	readonly id?: string;
}

/**
 * 新建 / 编辑工作空间的弹窗。
 *
 * 与参照实现同形态：一个真正的对话框，里面是名称 + 图标网格 + 保存 / 取消（编辑时多一个删除）。
 * 之前把这几件事塞进侧栏的浮层里，点「新建」会直接多出一个没名字的分组，连点几次就多出好几个，
 * 用户既看不到自己在新建什么也没法撤销（见 ADR-0193 修订记录）。
 */
export function WorkspaceEditorDialog({
	target,
	onClose,
}: {
	target: WorkspaceEditorTarget;
	onClose: () => void;
}): JSX.Element {
	const { t } = useTranslation("project");
	const state = useAtomValue(workspaceStateAtom);
	const createWorkspace = useSetAtom(createWorkspaceAtom);
	const renameWorkspace = useSetAtom(renameWorkspaceAtom);
	const setWorkspaceIcon = useSetAtom(setWorkspaceIconAtom);
	const removeWorkspace = useSetAtom(removeWorkspaceAtom);

	const editing = target.id ? state.groups.find((group) => group.id === target.id) : undefined;
	const [name, setName] = useState(editing?.name ?? "");
	const [icon, setIcon] = useState<WorkspaceIconKey>(editing?.icon ?? WORKSPACE_ICON_VALUES[0]);
	const inputRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		inputRef.current?.focus();
	}, []);

	const canSave = name.trim().length > 0;
	const save = (): void => {
		if (!canSave) return;
		if (editing) {
			renameWorkspace({ id: editing.id, name });
			setWorkspaceIcon({ id: editing.id, icon });
		} else {
			createWorkspace({ name, icon });
		}
		onClose();
	};

	return (
		<Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
			<DialogContent className="max-w-[min(460px,calc(100%-2rem))]">
				<DialogHeader>
					<DialogTitle>{editing ? t("workspace.edit") : t("workspace.new")}</DialogTitle>
					<DialogDescription>{t("workspace.editorDescription")}</DialogDescription>
				</DialogHeader>
				<form
					className="grid gap-4"
					onSubmit={(event) => {
						event.preventDefault();
						save();
					}}
				>
					<label className="grid gap-1.5">
						<span className="text-[12px] font-medium text-muted-foreground">{t("workspace.nameLabel")}</span>
						<Input
							ref={inputRef}
							value={name}
							onChange={(event) => setName(event.target.value)}
							placeholder={t("workspace.defaultName")}
							aria-label={t("workspace.nameLabel")}
						/>
					</label>
					<div className="grid gap-1.5">
						<span className="text-[12px] font-medium text-muted-foreground">{t("workspace.icon")}</span>
						<div className="grid grid-cols-10 gap-1" role="group" aria-label={t("workspace.icon")}>
							{WORKSPACE_ICON_VALUES.map((key) => {
								const active = key === icon;
								return (
									<Button
										key={key}
										type="button"
										size="icon-sm"
										variant="ghost"
										aria-label={key}
										title={key}
										aria-pressed={active}
										className={cn(
											"text-muted-foreground",
											active && "border border-primary bg-primary/10 text-primary hover:bg-primary/15",
										)}
										onClick={() => setIcon(key)}
									>
										<span className={cn(workspaceIconClass(key), "size-4")} aria-hidden="true" />
									</Button>
								);
							})}
						</div>
					</div>
					<DialogFooter className="gap-1">
						{editing ? (
							<Button
								type="button"
								variant="ghost"
								className="mr-auto text-destructive hover:bg-destructive/10 hover:text-destructive"
								onClick={() => {
									removeWorkspace(editing.id);
									onClose();
								}}
							>
								{t("workspace.remove")}
							</Button>
						) : null}
						<Button type="button" variant="ghost" onClick={onClose}>
							{t("workspace.cancel")}
						</Button>
						<Button type="submit" disabled={!canSave}>
							{t("workspace.save")}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
