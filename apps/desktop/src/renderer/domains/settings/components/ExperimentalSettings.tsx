import { CodemodeSettingsSectionView, SettingsPageShellView } from "@astravia-org/theme-ui/settings";
import { useTranslation } from "react-i18next";
import type { CodemodeLevel } from "@astravia/coding-agent/settings";
import { RuntimeConfigurationSections } from "./RuntimeConfigurationSections";
import { useRuntimeConfigurationModel } from "./useRuntimeConfigurationModel";
import { useSettingsPageHeader } from "./useSettingsPageHeader";
import { SETTINGS_SECTION } from "../registry";

const EXPERIMENTAL_CONFIGURATION_ID = "coding.experimental";
/** 渲染进程只取类型，不把 coding-agent 的运行时代码打进界面包；档位清单与配置定义保持一致。 */
const CODEMODE_LEVELS = ["off", "auto", "prefer", "only"] as const satisfies readonly CodemodeLevel[];
const CODEMODE_PATH = ["codemode"] as const;
const BENEFIT_KEYS = ["roundTrips", "context", "parallel"] as const;
const COST_KEYS = ["quality", "experimental"] as const;

function isCodemodeLevel(value: unknown): value is CodemodeLevel {
	return (CODEMODE_LEVELS as readonly unknown[]).includes(value);
}

/**
 * 仍在调整的功能。Codemode 有自己手写的分区，其余条目来自
 * `presentation.group === "experimental"` 的运行时配置，仍按通用方式渲染。
 */
export function ExperimentalSettings(): JSX.Element {
	const { t } = useTranslation("settings");
	useSettingsPageHeader({ title: t("tabExperimental") });
	const model = useRuntimeConfigurationModel("experimental");
	const section = SETTINGS_SECTION["experimental-features"];

	const codemodeField = model.sections
		.find((candidate) => candidate.configurationId === EXPERIMENTAL_CONFIGURATION_ID)
		?.fields.find((field) => field.path.join(".") === CODEMODE_PATH.join("."));
	const level: CodemodeLevel = isCodemodeLevel(codemodeField?.value) ? codemodeField.value : "off";
	const genericModel = {
		...model,
		sections: model.sections
			.map((candidate) => ({
				...candidate,
				fields: candidate.fields.filter((field) => field.path.join(".") !== CODEMODE_PATH.join(".")),
			}))
			.filter((candidate) => candidate.fields.length > 0),
	};

	return (
		<SettingsPageShellView>
			{codemodeField ? (
				<CodemodeSettingsSectionView
					section={SETTINGS_SECTION["experimental-codemode"]}
					title={t("experimentalCodemode.title")}
					badgeLabel={t("experimentalCodemode.badge")}
					intro={t("experimentalCodemode.intro")}
					benefitsTitle={t("experimentalCodemode.benefitsTitle")}
					benefits={BENEFIT_KEYS.map((key) => t(`experimentalCodemode.benefits.${key}`))}
					costTitle={t("experimentalCodemode.costTitle")}
					costs={COST_KEYS.map((key) => t(`experimentalCodemode.costs.${key}`))}
					levelsLabel={t("experimentalCodemode.levelsLabel")}
					options={CODEMODE_LEVELS.map((value) => ({
						value,
						label: t(`experimentalCodemode.levels.${value}.label`),
						description: t(`experimentalCodemode.levels.${value}.description`),
					}))}
					value={level}
					onChange={(next) => model.actions.update(EXPERIMENTAL_CONFIGURATION_ID, CODEMODE_PATH, next)}
					footnote={t("experimentalCodemode.footnote")}
					closeLabel={t("experimentalCodemode.close")}
				/>
			) : null}
			<RuntimeConfigurationSections model={genericModel} settingsSection={section} />
		</SettingsPageShellView>
	);
}
