import { ModelSelect } from "@shared/components/ModelSelect";
import { SettingRow } from "@astravia-org/theme-ui/settings";
import type { SessionAssistanceSettingsModel, SessionAssistanceTask } from "./useSessionAssistanceSettingsModel";

export interface SessionAssistanceModelRowProps {
	model: SessionAssistanceSettingsModel;
	task: SessionAssistanceTask;
	border?: boolean;
}

/** 一组会话辅助任务的专用模型：清空即跟随会话；选了模型才出现该模型自己的推理档位。 */
export function SessionAssistanceModelRow({ model, task, border = true }: SessionAssistanceModelRowProps): JSX.Element {
	const labels = model.labels.tasks[task];
	const preference = model.preferences[task];
	return (
		<SettingRow title={labels.title} description={labels.description} border={border}>
			<ModelSelect
				value={preference?.modelKey ?? null}
				onChange={(modelKey) => model.actions.selectModel(task, modelKey)}
				allowClear
				clearLabel={model.labels.followSession}
				placeholder={model.labels.followSession}
				ariaLabel={labels.title}
				disabled={model.loading}
				reasoning={{
					value: preference?.reasoning,
					onChange: (level) => model.actions.selectReasoning(task, level),
				}}
			/>
		</SettingRow>
	);
}
