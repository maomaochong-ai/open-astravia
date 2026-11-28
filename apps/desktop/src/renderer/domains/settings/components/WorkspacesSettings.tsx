import { useAtom } from "jotai";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, cn } from "@astravia-org/ui";
import {
	MAIN_SPACE,
	MAIN_SPACE_ICON,
	reorderSpace,
	SPACE_ICONS,
	spacesAtom,
	type SpaceIcon,
} from "@shared/store/spaces";
import { WorkspaceEditorDialog } from "@domains/project/components/sidebar/WorkspaceEditorDialog";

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
	const [editor, setEditor] = useState<{ id?: string } | null>(null);

	const features = [
		{ icon: "icon-[solar--layers-minimalistic-linear]", title: t("workspaces.featureGroupTitle"), description: t("workspaces.featureGroupDescription") },
		{ icon: "icon-[solar--widget-4-linear]", title: t("workspaces.featureSwitcherTitle"), description: t("workspaces.featureSwitcherDescription") },
		{ icon: "icon-[solar--trash-bin-minimalistic-linear]", title: t("workspaces.featureRemoveTitle"), description: t("workspaces.featureRemoveDescription") },
	];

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

			<section className="overflow-hidden rounded-xl border border-border bg-card">
				<div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3">
					<span className="text-[13px] font-semibold text-foreground">{t("workspaces.listTitle")}</span>
					<Button size="sm" onClick={() => setEditor({})}>
						<span className="icon-[solar--add-circle-linear] size-4" aria-hidden="true" />
						{t("workspaces.new")}
					</Button>
				</div>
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
							className="icon-[solar--hamburger-menu-linear] size-4 shrink-0 cursor-grab text-muted-foreground/60"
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
								onClick={() => setEditor({ id: space.id })}
							>
								<span className="icon-[solar--pen-2-linear] size-3.5" aria-hidden="true" />
							</Button>
							<Button
								variant="ghost"
								size="icon-xs"
								aria-label={t("workspaces.removeNamed", { name: space.name })}
								title={t("workspaces.removeNamed", { name: space.name })}
								onClick={() =>
									setSpaces((current) => ({
										spaces: current.spaces.filter((item) => item.id !== space.id),
										selected: current.selected === space.id ? MAIN_SPACE : current.selected,
										projects: Object.fromEntries(
											Object.entries(current.projects).filter(([, owner]) => owner !== space.id),
										),
										conversations: Object.fromEntries(
											Object.entries(current.conversations).filter(([, owner]) => owner !== space.id),
										),
										locations: Object.fromEntries(
											Object.entries(current.locations).filter(([key]) => key !== space.id),
										),
									}))
								}
							>
								<span className="icon-[solar--trash-bin-minimalistic-linear] size-3.5" aria-hidden="true" />
							</Button>
						</div>
					</div>
				))}
			</section>
			{editor ? <WorkspaceEditorDialog target={editor} onClose={() => setEditor(null)} /> : null}
		</div>
	);
}
