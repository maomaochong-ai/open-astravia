import { SettingSection, settingRowDividerClass } from "@astravia-org/theme-ui/settings";
import { ButtonGroup, ButtonGroupItem, cn } from "@astravia-org/ui";
import { SETTINGS_SECTION } from "../registry";
import type { ArchivedSessionsSettingsModel } from "./useArchivedSessionsSettingsModel";

/**
 * 设置 → 已归档 → 已归档会话。
 *
 * 归档的会话在这里恢复（回到侧边栏）或从归档列表移除；移除只忘掉归档记录，
 * 不删磁盘上的会话文件。与项目区不同，会话量少、结构简单，不做多选。
 */
export function ArchivedSessionsSettingsView({ model }: { model: ArchivedSessionsSettingsModel }): JSX.Element {
	const { sessions, labels, actions } = model;

	return (
		<div className="mx-auto w-full max-w-[680px] px-8 pt-2 pb-4">
			<SettingSection title={labels.sectionTitle} section={SETTINGS_SECTION["archived-sessions"]}>
				{sessions.length === 0 ? (
					<p className="px-4 py-8 text-center text-[13px] text-muted-foreground">{labels.empty}</p>
				) : (
					sessions.map((entry) => (
						<div
							key={entry.path}
							className={cn("relative flex items-center gap-3 px-4 py-3.5", settingRowDividerClass)}
						>
							<div className="min-w-0 flex-1">
								<div className="truncate text-[13px] font-medium text-foreground" title={entry.name}>
									{entry.name}
								</div>
								<div className="mt-0.5 truncate text-[11px] text-muted-foreground" title={entry.path}>
									{entry.path}
								</div>
							</div>
							<ButtonGroup blur={false} shape="square" variant="flat">
								<ButtonGroupItem
									title={labels.unarchive}
									aria-label={labels.unarchive}
									icon={<span className="icon-[solar--archive-up-linear] size-3.5" aria-hidden="true" />}
									onClick={() => actions.unarchive(entry.path)}
								/>
								<ButtonGroupItem
									title={labels.deleteSession}
									aria-label={labels.deleteSession}
									icon={<span className="icon-[solar--trash-bin-trash-linear] size-3.5" aria-hidden="true" />}
									className="hover:text-destructive"
									onClick={() => actions.delete(entry.path)}
								/>
							</ButtonGroup>
						</div>
					))
				)}
			</SettingSection>
		</div>
	);
}
