import type { JSX } from "react";
import { ButtonGroup, ButtonGroupItem, cn } from "@astravia-org/ui";
import { SettingSection, type SettingSectionMeta, settingRowDividerClass } from "./SettingChrome";

export interface ArchivedProjectRowView {
	readonly path: string;
	readonly name: string;
}

export interface ArchivedProjectsSettingsViewLabels {
	readonly title: string;
	readonly empty: string;
	readonly sectionTitle: string;
	readonly unarchive: string;
	readonly deleteProject: string;
	readonly selectProject: (name: string) => string;
	/** 已带数量的失败提示，仅在 failedCount > 0 时显示。 */
	readonly batchFailed: string;
}

export interface ArchivedProjectsSettingsViewProps {
	readonly labels: ArchivedProjectsSettingsViewLabels;
	readonly projects: readonly ArchivedProjectRowView[];
	readonly section: SettingSectionMeta;
	readonly selected: ReadonlySet<string>;
	/** 多选模式：由页头的选择/完成按钮控制，行首才出现选框。 */
	readonly selecting: boolean;
	readonly busy?: boolean;
	readonly failedCount?: number;
	readonly onUnarchive: (path: string) => void;
	readonly onDelete: (path: string) => void;
	readonly onToggleSelected: (path: string) => void;
}

function SelectBox({
	checked,
	label,
	disabled,
	onToggle,
}: {
	checked: boolean;
	label: string;
	disabled?: boolean;
	onToggle: () => void;
}): JSX.Element {
	return (
		<button
			type="button"
			role="checkbox"
			aria-checked={checked}
			aria-label={label}
			disabled={disabled}
			onClick={onToggle}
			className={cn(
				"flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors disabled:opacity-50",
				checked ? "border-primary bg-primary" : "border-border bg-card hover:bg-accent",
			)}
		>
			{checked && <span aria-hidden="true" className="icon-[mdi--check] h-3 w-3 text-primary-foreground" />}
		</button>
	);
}

/**
 * 设置 → 已归档。
 *
 * 平时就是一张普通列表；点页头的「选择」进入多选，行首出现选框，批量操作走底部的
 * 悬浮按钮条（全选 / 取消归档 / 删除 + 完成），删除仍需一次确认。
 */
export function ArchivedProjectsSettingsView({
	labels,
	projects,
	section,
	selected,
	selecting,
	busy = false,
	failedCount = 0,
	onUnarchive,
	onDelete,
	onToggleSelected,
}: ArchivedProjectsSettingsViewProps): JSX.Element {
	return (
		<div className="mx-auto w-full max-w-[680px] px-8 pt-2 pb-4">
			{projects.length === 0 ? (
				<SettingSection title={labels.sectionTitle} section={section}>
					<div className="flex flex-col items-center gap-2.5 px-4 py-16 text-center">
						<span className="icon-[mdi--archive-off-outline] h-8 w-8 text-muted-foreground" />
						<p className="text-[13px] text-muted-foreground">{labels.empty}</p>
					</div>
				</SettingSection>
			) : (
				<SettingSection title={labels.sectionTitle} section={section}>
					{failedCount > 0 && (
						<div
							role="alert"
							className="mx-4 border-b border-border/60 py-2 text-[12px] text-destructive dark:border-border"
						>
							{labels.batchFailed}
						</div>
					)}
					{projects.map((entry) => (
						<div
							key={entry.path}
							className={cn(
								"relative flex items-center gap-3 px-4 py-3.5",
								settingRowDividerClass,
								selecting && "cursor-pointer hover:bg-accent/40",
							)}
							// 多选时整行可点；行内的选框和操作按钮自己处理点击，不再冒泡回行。
							onClick={
								selecting
									? (event) => {
											if ((event.target as HTMLElement).closest("button")) return;
											onToggleSelected(entry.path);
										}
									: undefined
							}
						>
							{selecting && (
								<SelectBox
									checked={selected.has(entry.path)}
									label={labels.selectProject(entry.name)}
									disabled={busy}
									onToggle={() => onToggleSelected(entry.path)}
								/>
							)}
							<div className="min-w-0 flex-1">
								<div className="text-[13px] font-medium text-foreground">{entry.name}</div>
								<div className="mt-0.5 truncate text-[11px] text-muted-foreground">{entry.path}</div>
							</div>
							<ButtonGroup blur={false} shape="square" variant="flat">
								<ButtonGroupItem
									title={labels.unarchive}
									aria-label={labels.unarchive}
									disabled={busy}
									icon={<span className="icon-[solar--archive-up-linear] size-3.5" aria-hidden="true" />}
									onClick={() => onUnarchive(entry.path)}
								/>
								<ButtonGroupItem
									title={labels.deleteProject}
									aria-label={labels.deleteProject}
									disabled={busy}
									icon={<span className="icon-[solar--trash-bin-trash-linear] size-3.5" aria-hidden="true" />}
									className="hover:text-destructive"
									onClick={() => onDelete(entry.path)}
								/>
							</ButtonGroup>
						</div>
					))}
				</SettingSection>
			)}
		</div>
	);
}
