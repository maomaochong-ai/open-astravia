import type { CodemodeLevel } from "@astravia/coding-agent/settings";
import {
	CodemodeSettingRowView,
	MotionSelect,
	SettingRow,
	SettingSection,
} from "@astravia-org/theme-ui/settings";
import {
	Button,
	cn,
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
	Switch,
} from "@astravia-org/ui";
import { useMemo, useState } from "react";
import { SettingsAiAssist } from "../ai-assist";
import { SETTINGS_SECTION } from "../registry";
import { ImageGenerationSettingsSection } from "./ImageGenerationSettingsSection";
import type { ImageGenerationSettingsModel } from "./useImageGenerationSettingsModel";
import { RuntimeConfigurationSections } from "./RuntimeConfigurationSections";
import { SessionAssistanceModelRow } from "./SessionAssistanceModelRow";
import { type AgentSettingsModel, CODEMODE_LEVELS } from "./useAgentSettingsModel";
import type { RuntimeConfigurationModel } from "./useRuntimeConfigurationModel";
import type { SessionAssistanceSettingsModel } from "./useSessionAssistanceSettingsModel";
import { useSettingsPageHeader } from "./useSettingsPageHeader";
import type { VideoGenerationSettingsModel } from "./useVideoGenerationSettingsModel";
import { VideoGenerationSettingsSection } from "./VideoGenerationSettingsSection";

const CODEMODE_CONFIGURATION_ID = "coding.experimental";
const CODEMODE_PATH = ["codemode"] as const;

function isCodemodeLevel(value: unknown): value is CodemodeLevel {
	return (CODEMODE_LEVELS as readonly unknown[]).includes(value);
}

export interface AgentSettingsViewProps {
	model: AgentSettingsModel;
	imageGeneration: ImageGenerationSettingsModel;
	videoGeneration: VideoGenerationSettingsModel;
	runtimeConfiguration: RuntimeConfigurationModel;
	sessionAssistance: SessionAssistanceSettingsModel;
}

/**
 * 自定义指令：设置项右侧只放一个入口按钮，点开 Dialog 编辑，点「应用」才写入；
 * 关闭未应用则放弃草稿，回到已保存的内容。
 */
function CustomInstructionsDialog({ model }: { model: AgentSettingsModel }): JSX.Element {
	const [open, setOpen] = useState(false);
	const close = (next: boolean) => {
		if (!next) model.actions.discardCustomPromptDraft();
		setOpen(next);
	};
	return (
		<Dialog open={open} onOpenChange={close}>
			<DialogTrigger asChild>
				<Button variant="field">
					<span className="icon-[mdi--pencil-outline] h-3.5 w-3.5 text-muted-foreground" />
					{model.labels.customInstructionsEdit}
				</Button>
			</DialogTrigger>
			<DialogContent className="sm:max-w-[520px]">
				<DialogHeader>
					<DialogTitle>{model.labels.customInstructions}</DialogTitle>
					<DialogDescription>{model.labels.customInstructionsDescription}</DialogDescription>
				</DialogHeader>
				<textarea
					value={model.customPrompt}
					onChange={(event) => model.actions.setCustomPrompt(event.target.value)}
					placeholder={model.labels.customInstructionsPlaceholder}
					className={cn(
						"w-full resize-y rounded-lg bg-card px-3 py-2 text-[13px] leading-relaxed text-foreground outline-none transition-colors focus:border-primary/50",
					)}
					style={{ minHeight: "200px" }}
				/>
				<DialogFooter>
					<Button variant="ghost" size="sm" onClick={() => close(false)}>
						{model.labels.cancel}
					</Button>
					<Button
						variant="primary"
						size="sm"
						className="min-w-[76px]"
						disabled={!model.dirty || model.saving}
						onClick={() => void model.actions.applyPersonalization().then(() => setOpen(false))}
					>
						{model.saving ? model.labels.saving : model.labels.apply}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

export function AgentSettingsView({
	model,
	imageGeneration,
	videoGeneration,
	runtimeConfiguration,
	sessionAssistance,
}: AgentSettingsViewProps): JSX.Element {
	useSettingsPageHeader({ title: model.labels.title, action: <SettingsAiAssist tabId="agent" /> });
	const personaOptions = useMemo(
		() => model.personas.map((persona) => ({ value: persona.id, label: persona.label })),
		[model.personas],
	);

	const codemodeField = runtimeConfiguration.sections
		.find((section) => section.configurationId === CODEMODE_CONFIGURATION_ID)
		?.fields.find((field) => field.path.join(".") === CODEMODE_PATH.join("."));
	const codemodeLevel: CodemodeLevel = isCodemodeLevel(codemodeField?.value) ? codemodeField.value : "prefer";

	// Codemode 已归入顶部「功能增强」分组，避免下方通用运行时分区重复渲染。
	const remainingRuntimeConfiguration = useMemo<RuntimeConfigurationModel>(
		() => ({
			...runtimeConfiguration,
			sections: runtimeConfiguration.sections
				.map((section) => {
					const filteredFields = section.fields.filter((field) => {
						if (section.configurationId !== CODEMODE_CONFIGURATION_ID) return true;
						return field.path.join(".") !== CODEMODE_PATH.join(".");
					});
					return {
						...section,
						fields: filteredFields.map((field, index) => ({ ...field, border: index < filteredFields.length - 1 })),
					};
				})
				.filter((section) => section.fields.length > 0),
		}),
		[runtimeConfiguration],
	);

	return (
		<div className="mx-auto w-full max-w-[680px] px-8 pt-2 pb-4">
			<SettingSection title={model.labels.sections.enhancements} section={SETTINGS_SECTION["agent-enhancements"]}>
				{codemodeField ? (
					<CodemodeSettingRowView
						title={model.labels.codemode.title}
						intro={model.labels.codemode.intro}
						benefitsTitle={model.labels.codemode.benefitsTitle}
						benefits={model.labels.codemode.benefits}
						costTitle={model.labels.codemode.costTitle}
						costs={model.labels.codemode.costs}
						levelsLabel={model.labels.codemode.levelsLabel}
						options={model.labels.codemode.options}
						value={codemodeLevel}
						onChange={(next) =>
							runtimeConfiguration.actions.update(CODEMODE_CONFIGURATION_ID, CODEMODE_PATH, next)
						}
						footnote={model.labels.codemode.footnote}
						closeLabel={model.labels.codemode.close}
					/>
				) : null}
				<SettingRow title={model.labels.deferredTools} description={model.labels.deferredToolsDescription}>
					<Switch
						checked={model.deferredToolsEnabled}
						onCheckedChange={model.actions.toggleDeferredTools}
						aria-label={model.labels.deferredTools}
					/>
				</SettingRow>
				<SettingRow title={model.labels.inputPrediction} description={model.labels.inputPredictionDescription}>
					<Switch
						checked={model.promptPredictionEnabled}
						onCheckedChange={model.actions.togglePromptPrediction}
						aria-label={model.labels.inputPrediction}
					/>
				</SettingRow>
				{/* 不随输入预测开关禁用：关闭时也能预设模型。 */}
				<SessionAssistanceModelRow model={sessionAssistance} task="promptPrediction" />
				<SettingRow title={model.labels.inputMcpReferences} description={model.labels.inputMcpReferencesDescription}>
					<Switch
						checked={model.inputMcpReferencesEnabled}
						onCheckedChange={model.actions.toggleInputMcpReferences}
						aria-label={model.labels.inputMcpReferences}
					/>
				</SettingRow>
				<SettingRow title={model.labels.agentSkill} description={model.labels.agentSkillDescription} border={false}>
					<Switch
						checked={model.agentSkillsEnabled}
						onCheckedChange={model.actions.toggleAgentSkills}
						aria-label={model.labels.agentSkill}
					/>
				</SettingRow>
			</SettingSection>

			<SettingSection
				title={model.labels.sections.personalization}
				section={SETTINGS_SECTION["agent-personalization"]}
				description={model.labels.agentDescription}
			>
				<SettingRow title={model.labels.persona} description={model.selectedPersona?.description}>
					<MotionSelect
						value={model.personaId}
						onValueChange={(value) => void model.actions.selectPersona(value)}
						options={personaOptions}
						placeholder={model.labels.defaultPersona}
						aria-label={model.labels.persona}
					/>
				</SettingRow>
				<SettingRow
					title={model.labels.customInstructions}
					description={model.labels.customInstructionsDescription}
				>
					<CustomInstructionsDialog model={model} />
				</SettingRow>
				<SessionAssistanceModelRow model={sessionAssistance} task="title" border={false} />
			</SettingSection>

			<ImageGenerationSettingsSection model={imageGeneration} />
			<VideoGenerationSettingsSection model={videoGeneration} />

			<RuntimeConfigurationSections model={remainingRuntimeConfiguration} />
		</div>
	);
}
