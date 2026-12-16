import type { CodemodeLevel } from "@astravia/coding-agent/settings";
import type { PersonaOption } from "@preload/api.js";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { SETTINGS_SECTION } from "../registry";
import { recordSettingsUsage } from "./recordSettingsUsage";

/** 渲染进程只取类型，不把 coding-agent 的运行时代码打进界面包；档位清单与配置定义保持一致。 */
export const CODEMODE_LEVELS = ["off", "auto", "prefer", "only"] as const satisfies readonly CodemodeLevel[];
const CODEMODE_BENEFIT_KEYS = ["roundTrips", "context", "parallel"] as const;
const CODEMODE_COST_KEYS = ["quality"] as const;

const PERSONA_I18N_KEYS = {
	default: {
		label: "personas.default.label",
		description: "personas.default.description",
	},
	pragmatic: {
		label: "personas.pragmatic.label",
		description: "personas.pragmatic.description",
	},
	interactive: {
		label: "personas.interactive.label",
		description: "personas.interactive.description",
	},
} as const;

type PersonaI18nKey = (typeof PERSONA_I18N_KEYS)[keyof typeof PERSONA_I18N_KEYS]["label" | "description"];

function localizePersona(persona: PersonaOption, t: (key: PersonaI18nKey) => string): PersonaOption {
	const keys = PERSONA_I18N_KEYS[persona.id as keyof typeof PERSONA_I18N_KEYS];
	if (!keys) return persona;
	return {
		...persona,
		label: t(keys.label),
		description: t(keys.description),
	};
}

export interface AgentCodemodeLabels {
	title: string;
	intro: string;
	benefitsTitle: string;
	benefits: readonly string[];
	costTitle: string;
	costs: readonly string[];
	levelsLabel: string;
	options: readonly { value: CodemodeLevel; label: string; description: string }[];
	footnote: string;
	close: string;
}

export interface AgentSettingsModel {
	actions: {
		applyPersonalization: () => Promise<void>;
		/** 放弃弹窗里未应用的草稿，回到已应用的自定义指令。 */
		discardCustomPromptDraft: () => void;
		/** 换人设：立即生效，只带上已应用的自定义指令，不把弹窗里没点应用的草稿一并写入。 */
		selectPersona: (value: string) => Promise<void>;
		setCustomPrompt: (value: string) => void;
		setPersonaId: (value: string) => void;
		toggleAgentSkills: (checked: boolean) => void;
		toggleInputMcpReferences: (checked: boolean) => void;
		togglePromptPrediction: (checked: boolean) => void;
		toggleDeferredTools: (checked: boolean) => void;
	};
	agentSkillsEnabled: boolean;
	deferredToolsEnabled: boolean;
	inputMcpReferencesEnabled: boolean;
	customPrompt: string;
	dirty: boolean;
	justSaved: boolean;
	labels: AgentSettingsLabels;
	personaId: string;
	personas: readonly PersonaOption[];
	promptPredictionEnabled: boolean;
	saving: boolean;
	selectedPersona?: PersonaOption;
}

interface AgentSettingsLabels {
	agentDescription: string;
	agentSkill: string;
	agentSkillDescription: string;
	deferredTools: string;
	deferredToolsDescription: string;
	applied: string;
	apply: string;
	cancel: string;
	codemode: AgentCodemodeLabels;
	customInstructions: string;
	customInstructionsDescription: string;
	customInstructionsEdit: string;
	customInstructionsPlaceholder: string;
	defaultPersona: string;
	inputMcpReferences: string;
	inputMcpReferencesDescription: string;
	inputPrediction: string;
	inputPredictionDescription: string;
	persona: string;
	saving: string;
	sections: {
		enhancements: string;
		personalization: string;
	};
	title: string;
}

export function useAgentSettingsModel(): AgentSettingsModel {
	const { t } = useTranslation("settings");
	const [personas, setPersonas] = useState<PersonaOption[]>([]);
	const [personaId, setPersonaId] = useState("default");
	const [customPrompt, setCustomPrompt] = useState("");
	const [applied, setApplied] = useState({ personaId: "default", customPrompt: "" });
	const [saving, setSaving] = useState(false);
	const [justSaved, setJustSaved] = useState(false);
	const [promptPredictionEnabled, setPromptPredictionEnabled] = useState(false);
	const [inputMcpReferencesEnabled, setInputMcpReferencesEnabled] = useState(false);
	const [agentSkillsEnabled, setAgentSkillsEnabled] = useState(true);
	// 按需加载默认开：非核心工具收进索引，用到再加载；用户可关掉退回全量下发。
	const [deferredToolsEnabled, setDeferredToolsEnabled] = useState(true);

	useEffect(() => {
		void window.astravia.session.getPersonas().then(setPersonas);
		void window.astravia.session.getPersonalization().then((config) => {
			setPersonaId(config.personaId);
			setCustomPrompt(config.customPrompt);
			setApplied(config);
		});
		void window.astravia.config.get().then((config) => {
			setPromptPredictionEnabled(config.experimental?.promptPrediction === true);
			setInputMcpReferencesEnabled(config.inputMcpReferences === true);
			setAgentSkillsEnabled(config.experimental?.agentSkills !== false);
			setDeferredToolsEnabled(config.experimental?.deferredTools !== false);
		});
	}, []);

	const togglePromptPrediction = useCallback((checked: boolean) => {
		setPromptPredictionEnabled(checked);
		void window.astravia.config.set({ experimental: { promptPrediction: checked } });
		recordSettingsUsage({ tab: "agent", action: checked ? "enabled" : "disabled", target: "prompt-prediction" });
	}, []);

	const toggleInputMcpReferences = useCallback((checked: boolean) => {
		setInputMcpReferencesEnabled(checked);
		void window.astravia.config.set({ inputMcpReferences: checked });
		recordSettingsUsage({ tab: "agent", action: checked ? "enabled" : "disabled", target: "input-mcp-references" });
	}, []);

	const toggleAgentSkills = useCallback((checked: boolean) => {
		setAgentSkillsEnabled(checked);
		void window.astravia.config.set({ experimental: { agentSkills: checked } });
		recordSettingsUsage({ tab: "agent", action: checked ? "enabled" : "disabled", target: "agent-skills" });
	}, []);

	const toggleDeferredTools = useCallback((checked: boolean) => {
		setDeferredToolsEnabled(checked);
		void window.astravia.config.set({ experimental: { deferredTools: checked } });
		recordSettingsUsage({ tab: "agent", action: checked ? "enabled" : "disabled", target: "deferred-tools" });
	}, []);

	const dirty = customPrompt !== applied.customPrompt;

	const localizedPersonas = useMemo(() => personas.map((persona) => localizePersona(persona, t)), [personas, t]);
	const selectedPersona = localizedPersonas.find((persona) => persona.id === personaId);

	const persist = useCallback(async (next: { personaId: string; customPrompt: string }) => {
		setSaving(true);
		const startedAt = performance.now();
		try {
			await window.astravia.session.setPersonalization(next);
			setApplied(next);
			recordSettingsUsage({
				tab: "agent",
				action: "saved",
				target: next.customPrompt.trim() ? "personalization-custom" : "personalization",
			});
			const elapsed = performance.now() - startedAt;
			if (elapsed < 450) await new Promise((resolve) => setTimeout(resolve, 450 - elapsed));
			setJustSaved(true);
			setTimeout(() => setJustSaved(false), 1500);
		} finally {
			setSaving(false);
		}
	}, []);

	const applyPersonalization = useCallback(
		() => persist({ personaId, customPrompt }),
		[customPrompt, personaId, persist],
	);

	const selectPersona = useCallback(
		async (value: string) => {
			setPersonaId(value);
			await persist({ personaId: value, customPrompt: applied.customPrompt });
		},
		[applied.customPrompt, persist],
	);

	const discardCustomPromptDraft = useCallback(() => setCustomPrompt(applied.customPrompt), [applied.customPrompt]);

	const labels = useMemo<AgentSettingsLabels>(
		() => ({
			agentDescription: t("agentDescription"),
			agentSkill: t("agentSettings.agentSkill"),
			agentSkillDescription: t("agentSettings.agentSkillDesc"),
			deferredTools: t("agentSettings.deferredTools"),
			deferredToolsDescription: t("agentSettings.deferredToolsDesc"),
			applied: t("agentSettings.applied"),
			apply: t("agentSettings.apply"),
			cancel: t("cancel"),
			codemode: {
				title: t("experimentalCodemode.title"),
				intro: t("experimentalCodemode.intro"),
				benefitsTitle: t("experimentalCodemode.benefitsTitle"),
				benefits: CODEMODE_BENEFIT_KEYS.map((key) => t(`experimentalCodemode.benefits.${key}`)),
				costTitle: t("experimentalCodemode.costTitle"),
				costs: CODEMODE_COST_KEYS.map((key) => t(`experimentalCodemode.costs.${key}`)),
				levelsLabel: t("experimentalCodemode.levelsLabel"),
				options: CODEMODE_LEVELS.map((value) => ({
					value,
					label: t(`experimentalCodemode.levels.${value}.label`),
					description: t(`experimentalCodemode.levels.${value}.description`),
				})),
				footnote: t("experimentalCodemode.footnote"),
				close: t("experimentalCodemode.close"),
			},
			customInstructions: t("agentSettings.customInstructions"),
			customInstructionsDescription: t("agentSettings.customInstructionsDesc"),
			customInstructionsEdit: t("agentSettings.customInstructionsEdit"),
			customInstructionsPlaceholder: t("agentSettings.customInstructionsPlaceholder"),
			defaultPersona: t("agentSettings.default"),
			inputMcpReferences: t("agentSettings.inputMcpReferences"),
			inputMcpReferencesDescription: t("agentSettings.inputMcpReferencesDesc"),
			inputPrediction: t("agentSettings.inputPrediction"),
			inputPredictionDescription: t("agentSettings.inputPredictionDesc"),
			persona: t("agentSettings.persona"),
			saving: t("agentSettings.saving"),
			sections: {
				enhancements: t(SETTINGS_SECTION["agent-enhancements"].titleKey),
				personalization: t(SETTINGS_SECTION["agent-personalization"].titleKey),
			},
			title: t("agentSettings.title"),
		}),
		[t],
	);

	return {
		actions: {
			applyPersonalization,
			discardCustomPromptDraft,
			selectPersona,
			setCustomPrompt,
			setPersonaId,
			toggleAgentSkills,
			toggleDeferredTools,
			toggleInputMcpReferences,
			togglePromptPrediction,
		},
		agentSkillsEnabled,
		deferredToolsEnabled,
		customPrompt,
		dirty,
		inputMcpReferencesEnabled,
		justSaved,
		labels,
		personaId,
		personas: localizedPersonas,
		promptPredictionEnabled,
		saving,
		selectedPersona,
	};
}
