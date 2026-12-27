import { SwarmSkillStage, type SwarmSkillStageTarget } from "@domains/abilities/components/swarm/SwarmSkillStage";
import { SwarmGuideRow } from "@domains/agent-swarm/SwarmGuideRow";
import { ModelSelect } from "@shared/components/ModelSelect";
import { SettingsPageShellView, SettingRow, SettingSection } from "@astravia-org/theme-ui/settings";
import { chromeButtonGroupVariant } from "@astravia-org/theme-ui/shared";
import { SwarmBannerView, PixelBee, SWARM_COORDINATOR_COLOR } from "@astravia-org/theme-ui/swarm";
import { ButtonGroup, ButtonGroupItem } from "@astravia-org/ui/button-group";
import { Stepper, Switch } from "@astravia-org/ui";
import { useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { SETTINGS_SECTION } from "../registry";
import { SWARM_MAX_ACTIVE_WORKERS, SWARM_MAX_WORKERS_PER_SWARM } from "../swarm-settings";
import { EditableEntryList } from "./EditableEntryList";
import { useSettingsPageHeader } from "./useSettingsPageHeader";
import { useSwarmSettingsModel } from "./useSwarmSettingsModel";

/** 设置 → 蜂巢模式：顶部横幅、开关、工蜂与安全设置；蜂巢技能管理与新建在页头右侧。 */
export function SwarmSettings(): JSX.Element {
	const { t } = useTranslation("settings");
	const model = useSwarmSettingsModel();
	const navigate = useNavigate();
	const [skillStage, setSkillStage] = useState<SwarmSkillStageTarget | null>(null);
	const bannerRef = useRef<HTMLDivElement>(null);
	const { values, labels, actions } = model;

	useSettingsPageHeader({
		title: t("tabSwarm"),
		action: model.enabled ? (
			<ButtonGroup blur={false} variant={chromeButtonGroupVariant()} className="no-drag">
				<ButtonGroupItem
					label={labels.manageSkills}
					icon={<span className="icon-[solar--widget-linear] size-3.5" aria-hidden="true" />}
					onClick={() => void navigate({ to: "/abilities" })}
				/>
				<ButtonGroupItem
					label={labels.createSkill}
					icon={<span className="icon-[solar--add-circle-linear] size-3.5" aria-hidden="true" />}
					onClick={() =>
						setSkillStage({ kind: "create", draft: { name: "", description: "", color: 0, body: "" } })
					}
				/>
			</ButtonGroup>
		) : undefined,
	});

	const stepperLabels = { increase: labels.increase, decrease: labels.decrease };

	return (
		<SettingsPageShellView>
			<div ref={bannerRef} className="mb-2.5">
				<SwarmBannerView motionPaused={false} />
			</div>
			{/* 页头已是「蜂巢模式」，这一组不再重复标题，只留给设置搜索定位。 */}
			<SettingSection title={null} section={SETTINGS_SECTION["swarm-mode"]}>
				<SettingRow
					icon={<PixelBee kind="queen" color={SWARM_COORDINATOR_COLOR} size={24} />}
					title={labels.enabled}
					description={labels.enabledDescription}
				>
					<Switch
						checked={model.enabled}
						onCheckedChange={actions.toggleEnabled}
						aria-label={labels.enabled}
					/>
				</SettingRow>
				<SwarmGuideRow />
			</SettingSection>
			{model.enabled ? (
				<>
					<SettingSection title={labels.workersSection} section={SETTINGS_SECTION["swarm-workers"]}>
						<SettingRow title={labels.workerDefaultModel} description={labels.workerDefaultModelDescription}>
							<div className="flex flex-col items-end gap-1.5">
								<ModelSelect
									value={values.workerDefaultModel === "" ? null : values.workerDefaultModel}
									onChange={actions.setWorkerDefaultModel}
									allowClear
									clearLabel={labels.followCoordinator}
									placeholder={labels.followCoordinator}
									ariaLabel={labels.workerDefaultModel}
								/>
								{model.workerDefaultModelUnavailable ? (
									<span className="flex max-w-[18rem] items-start gap-1 text-[11px] text-amber-500">
										<span className="icon-[mdi--alert-circle-outline] mt-px h-3.5 w-3.5 shrink-0" />
										<span>{labels.workerDefaultModelUnavailable}</span>
									</span>
								) : null}
							</div>
						</SettingRow>
						<SettingRow title={labels.maxActiveWorkers} description={labels.maxActiveWorkersDescription}>
							<Stepper
								value={values.maxActiveWorkers}
								min={SWARM_MAX_ACTIVE_WORKERS.min}
								max={SWARM_MAX_ACTIVE_WORKERS.max}
								onValueChange={actions.setMaxActiveWorkers}
								labels={stepperLabels}
								aria-label={labels.maxActiveWorkers}
							/>
						</SettingRow>
						<SettingRow
							title={labels.maxWorkersPerSwarm}
							description={labels.maxWorkersPerSwarmDescription}
							border={false}
						>
							<Stepper
								value={values.maxWorkersPerSwarm}
								min={SWARM_MAX_WORKERS_PER_SWARM.min}
								max={SWARM_MAX_WORKERS_PER_SWARM.max}
								onValueChange={actions.setMaxWorkersPerSwarm}
								labels={stepperLabels}
								aria-label={labels.maxWorkersPerSwarm}
							/>
						</SettingRow>
					</SettingSection>
					<SettingSection title={labels.safetySection} section={SETTINGS_SECTION["swarm-safety"]}>
						<EditableEntryList
							title={labels.dangerousCommandFlags}
							description={labels.dangerousCommandFlagsDescription}
							addLabel={labels.addFlag}
							placeholder={labels.flagPlaceholder}
							labels={labels.entryList}
							lockedEntries={model.builtinFlags}
							entries={model.customFlags}
							onSave={actions.saveFlag}
							onRemove={actions.removeFlag}
						/>
						<EditableEntryList
							title={labels.sandboxReadOnlyPaths}
							description={labels.sandboxReadOnlyPathsDescription}
							addLabel={labels.addPath}
							placeholder={labels.pathPlaceholder}
							labels={labels.entryList}
							entries={model.readOnlyPaths}
							onSave={actions.saveReadOnlyPath}
							onRemove={actions.removeReadOnlyPath}
						/>
					</SettingSection>
				</>
			) : null}
			{skillStage ? (
				<SwarmSkillStage
					target={skillStage}
					onCopy={(draft) => setSkillStage({ kind: "create", draft })}
					onChanged={() => undefined}
					onClose={() => setSkillStage(null)}
				/>
			) : null}
		</SettingsPageShellView>
	);
}
