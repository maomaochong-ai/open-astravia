import { useAtom, useSetAtom } from "jotai";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, cn } from "@astravia-org/ui";
import {
	MAIN_SPACE,
	MAIN_SPACE_ICON,
	reorderSpace,
	SPACE_ICONS,
	spaceEditorAtom,
	spacesAtom,
	forgetSpace,
	type SpaceIcon,
} from "@shared/store/spaces";
import { confirmDialogAtom } from "@shared/store/ui-atoms";
import { SettingSection } from "@astravia-org/theme-ui/settings";

/**
 * 设置 → 工作空间。
 *
 * 只看列表的话，用户不知道工作空间是「侧栏分组」还是会挪动磁盘上的目录，也找不到切换入口；
 * 所以先一句话 + 分行讲解交代清楚，再给管理列表。版式与参照实现一致：680px 容器、
 * 特性单卡片分行、列表在主空间一行之后接自定义空间，行可拖拽换位。
 */
export function WorkspacesSettings(): JSX.Element {
	const { t } = useTranslation("settings");
	const [state, setSpaces] = useAtom(spacesAtom);
	const setConfirm = useSetAtom(confirmDialogAtom);
	// 弹窗由根布局统一渲染（spaceEditorAtom），这里只负责把「新建 / 编辑」交出去。
	const editSpace = useSetAtom(spaceEditorAtom);

	const features = [
		{ icon: "icon-[solar--layers-minimalistic-linear]", title: t("workspaces.featureGroupTitle"), description: t("workspaces.featureGroupDescription") },
		{ icon: "icon-[solar--widget-4-linear]", title: t("workspaces.featureSwitcherTitle"), description: t("workspaces.featureSwitcherDescription") },
		{ icon: "icon-[solar--trash-bin-minimalistic-linear]", title: t("workspaces.featureRemoveTitle"), description: t("workspaces.featureRemoveDescription") },
	];

	/** 删除前先问一句：空间本身可重建，但归属会消失，误点一次要手动再摆一遍。 */
	const confirmRemove = (space: { id: string; name: string }): void => {
		setConfirm({
			title: t("workspaces.removeTitle", { name: space.name }),
			message: t("workspaces.removeDescription"),
			confirmLabel: t("workspaces.remove"),
			variant: "danger",
			onConfirm: () => setSpaces((current) => forgetSpace(current, space.id)),
		});
	};

	const iconOf = (icon: SpaceIcon): JSX.Element => (
		<span aria-hidden="true" className={cn(icon.kind === "solar" ? SPACE_ICONS[icon.value] : "", "size-3.5")}>
			{icon.kind === "emoji" ? icon.value : null}
		</span>
	);

	return (
		<div className="mx-auto w-full max-w-[680px] px-8 pt-2 pb-4">
			<h1 className="mb-1.5 text-[20px] font-bold text-foreground">{t("workspaces.settingsTitle")}</h1>
			<p className="mb-6 text-[13px] leading-relaxed text-muted-foreground">{t("workspaces.settingsIntro")}</p>

			<div className="mb-8">
				<h2 className="mb-3 text-[15px] font-semibold text-foreground">{t("workspaces.featuresTitle")}</h2>
				<ul className="overflow-hidden rounded-xl border border-border bg-card">
					{features.map((feature) => (
						<li key={feature.title} className="flex items-center gap-3 border-b border-border px-4 py-3 last:border-b-0">
							<span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
								<span aria-hidden="true" className={cn(feature.icon, "h-4 w-4")} />
							</span>
							<div className="min-w-0 flex-1">
								<div className="text-[13px] font-medium text-foreground">{feature.title}</div>
								<p className="mt-0.5 text-[12px] text-muted-foreground">{feature.description}</p>
							</div>
						</li>
					))}
				</ul>
			</div>

			<SettingSection
				section={{ id: "workspaces-list" }}
				title={
					<div className="flex items-center justify-between gap-3">
						<span>{t("workspaces.listTitle")}</span>
						<Button size="sm" onClick={() => editSpace({})}>
							<span className="icon-[solar--add-circle-linear] size-4" aria-hidden="true" />
							{t("workspaces.new")}
						</Button>
					</div>
				}
			>
				{/* 主空间固定存在：只有名称与图标，没有编辑与移除动作。 */}
				<div className="flex items-center gap-3 border-b border-border px-5 py-3.5">
					<span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
						{iconOf(MAIN_SPACE_ICON)}
					</span>
					<div className="min-w-0 flex-1 text-[13px] font-medium text-foreground">{t("workspaces.main")}</div>
				</div>
				{state.spaces.map((space) => (
					<div
						key={space.id}
						className="flex items-center gap-2 border-b border-border px-5 py-3 last:border-b-0"
						draggable
						onDragStart={(event) => event.dataTransfer.setData("application/x-astravia-space", space.id)}
						onDragOver={(event) => event.preventDefault()}
						onDrop={(event) => {
							event.preventDefault();
							const source = event.dataTransfer.getData("application/x-astravia-space");
							if (!source) return;
							setSpaces((current) => reorderSpace(current, source, space.id));
						}}
					>
						<span
							aria-hidden="true"
							className="icon-[solar--grip-vertical-linear] size-4 shrink-0 cursor-grab text-muted-foreground/60"
						/>
						<span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
							{iconOf(space.icon)}
						</span>
						<div className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">{space.name}</div>
						<div className="flex shrink-0 items-center gap-0.5">
							<Button
								variant="ghost"
								size="icon-xs"
								aria-label={t("workspaces.editNamed", { name: space.name })}
								title={t("workspaces.editNamed", { name: space.name })}
								onClick={() => editSpace({ space })}
							>
								<span className="icon-[solar--pen-2-linear] size-3.5" aria-hidden="true" />
							</Button>
							{/* 删除与编辑并排：参照实现把移除放在行上，而不是藏在编辑卡片里。 */}
							<Button
								variant="ghost"
								size="icon-xs"
								aria-label={t("workspaces.removeNamed", { name: space.name })}
								title={t("workspaces.removeNamed", { name: space.name })}
								onClick={() => confirmRemove(space)}
							>
								<span className="icon-[solar--trash-bin-minimalistic-linear] size-3.5" aria-hidden="true" />
							</Button>
						</div>
					</div>
				))}
			</SettingSection>
		</div>
	);
}
