import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { MotionSelect, SettingRow, SettingSection } from "@astravia-org/theme-ui/settings";
import { INPUT_FILL_CLASS, Input, Switch } from "@astravia-org/ui";
import { cn } from "@shared/lib/utils";
import { IMAGE_CUSTOM_PRESET, type NumericPreset, imageNumericPresets } from "./image-numeric-presets";
import type { RuntimeConfigurationFieldModel, RuntimeConfigurationModel } from "./useRuntimeConfigurationModel";
import { SETTINGS_SECTION, type SettingsSectionRegistration } from "../registry";

const RETRY_CONFIGURATION_ID = "coding.retry";
const RETRY_COUNT_PATH = "maxRetries";
// 与 runtime-core 的 RUNTIME_UNLIMITED_RETRIES 一致；渲染进程不引入 coding-agent 运行时代码。
const RETRY_COUNT_UNLIMITED = -1;
const RETRY_COUNT_PRESETS = [3, 5, 10] as const;

function RuntimeConfigurationControl({
	field,
	configurationId,
	customLabel,
	pleaseSelect,
	onChange,
}: {
	field: RuntimeConfigurationFieldModel;
	configurationId: string;
	customLabel: string;
	pleaseSelect: string;
	onChange: (value: string | number | boolean) => void;
}): JSX.Element {
	const { t } = useTranslation("settings");
	const fieldPath = field.path.join(".");
	const translate = (key: string, defaultValue: string): string =>
		String((t as (key: never, options: never) => string)(key as never, { defaultValue } as never));
	const presets = numericPresets(configurationId, field, fieldPath, translate);
	if (presets) {
		return (
			<NumericPresetControl
				field={field}
				presets={presets}
				customLabel={customLabel}
				customMinimum={configurationId === RETRY_CONFIGURATION_ID ? 0 : undefined}
				onChange={onChange}
			/>
		);
	}
	const { schema, value } = field;
	if (field.control === "ocr-provider-select") {
		return (
			<MotionSelect
				value={typeof value === "string" ? value : ""}
				onValueChange={onChange}
				placeholder={pleaseSelect}
				triggerClassName="min-w-[220px]"
				options={field.options ?? []}
				aria-label={field.title}
			/>
		);
	}
	if (schema.type === "boolean") {
		return <Switch checked={value === true} onCheckedChange={onChange} aria-label={field.title} />;
	}
	if (schema.type === "enum") {
		return (
			<MotionSelect
				value={typeof value === "string" ? value : ""}
				onValueChange={onChange}
				placeholder={pleaseSelect}
				triggerClassName="min-w-[160px]"
				options={field.options ?? (schema.enum ?? []).map((option) => ({ value: option, label: option }))}
				aria-label={field.title}
			/>
		);
	}
	const numeric = schema.type === "number" || schema.type === "integer";
	return (
		<Input
			type={numeric ? "number" : "text"}
			min={numeric ? schema.minimum : undefined}
			max={numeric ? schema.maximum : undefined}
			step={schema.type === "integer" ? 1 : undefined}
			aria-label={field.title}
			className={cn(INPUT_FILL_CLASS, "w-[200px] text-right tabular-nums")}
			value={typeof value === "string" || typeof value === "number" ? String(value) : ""}
			onChange={(event) => {
				if (!numeric) {
					onChange(event.target.value);
					return;
				}
				if (event.target.value !== "") onChange(Number(event.target.value));
			}}
		/>
	);
}

function numericPresets(
	configurationId: string,
	field: RuntimeConfigurationFieldModel,
	fieldPath: string,
	translate: (key: string, defaultValue: string) => string,
): readonly NumericPreset[] | undefined {
	if (configurationId === "coding.images") return imageNumericPresets(field.path);
	if (configurationId !== RETRY_CONFIGURATION_ID || fieldPath !== RETRY_COUNT_PATH) return undefined;
	const keyPrefix = `runtimeConfiguration.fields.${fieldPath}.options`;
	return [
		...RETRY_COUNT_PRESETS.map((value) => ({
			value,
			label: translate(`${keyPrefix}.${value}`, String(value)),
		})),
		{
			value: RETRY_COUNT_UNLIMITED,
			label: translate(`${keyPrefix}.unlimited`, "Unlimited"),
		},
	];
}

/**
 * A numeric field as common values, with Custom last.
 * Custom keeps the typed number locally until it leaves the field, so a multi-digit
 * value is not saved one digit at a time. Values outside the schema range are dropped.
 */
function NumericPresetControl({
	field,
	presets,
	customLabel,
	customMinimum,
	onChange,
}: {
	field: RuntimeConfigurationFieldModel;
	presets: readonly NumericPreset[];
	customLabel: string;
	customMinimum?: number;
	onChange: (value: number) => void;
}): JSX.Element {
	const numeric = typeof field.value === "number" ? field.value : undefined;
	const matched = presets.some((preset) => preset.value === numeric);
	const numericMinimum = customMinimum ?? field.schema.minimum;
	const draftFor = (value: number | undefined): string =>
		value === undefined || (numericMinimum !== undefined && value < numericMinimum) ? "" : String(value);
	const [editingCustom, setEditingCustom] = useState(false);
	const custom = editingCustom || !matched;
	const [draft, setDraft] = useState(draftFor(numeric));
	useEffect(() => {
		setDraft(draftFor(numeric));
	}, [numeric, numericMinimum]);

	const commit = (): void => {
		const minimum = numericMinimum ?? 1;
		const maximum = field.schema.maximum ?? Number.MAX_SAFE_INTEGER;
		const next = /^\d+$/.test(draft) ? Number(draft) : Number.NaN;
		if (!Number.isSafeInteger(next) || next < minimum || next > maximum) {
			setDraft(draftFor(numeric));
			return;
		}
		if (next !== numeric) onChange(next);
	};

	return (
		<div className="flex items-center justify-end gap-2">
			<MotionSelect
				value={custom ? IMAGE_CUSTOM_PRESET : String(numeric)}
				onValueChange={(next) => {
					if (next === IMAGE_CUSTOM_PRESET) {
						setEditingCustom(true);
						return;
					}
					setEditingCustom(false);
					onChange(Number(next));
				}}
				triggerClassName="min-w-[140px]"
				options={[
					...presets.map((preset) => ({ value: String(preset.value), label: preset.label })),
					{ value: IMAGE_CUSTOM_PRESET, label: customLabel },
				]}
				aria-label={field.title}
			/>
			{custom ? (
				<Input
					type="number"
					min={customMinimum ?? field.schema.minimum}
					max={field.schema.maximum}
					step={field.schema.type === "integer" ? 1 : undefined}
					aria-label={`${customLabel} ${field.title}`}
					className={cn(INPUT_FILL_CLASS, "w-28 text-right tabular-nums")}
					value={draft}
					onChange={(event) => setDraft(event.target.value)}
					onBlur={commit}
					onKeyDown={(event) => {
						if (event.key === "Enter") event.currentTarget.blur();
					}}
				/>
			) : null}
		</div>
	);
}

/** 内置运行时配置分区，默认挂在 Agent 配置页下方；「实验性功能」页传入自己的 settingsSection。 */
export function RuntimeConfigurationSections({
	model,
	settingsSection = SETTINGS_SECTION["agent-runtime"],
}: {
	model: RuntimeConfigurationModel;
	settingsSection?: SettingsSectionRegistration;
}): JSX.Element | null {
	if (model.sections.length === 0) return null;
	return (
		<>
			{model.sections.map((section) => (
				<div key={section.configurationId} className="mt-6 first:mt-0">
					<SettingSection
						title={section.title}
						section={settingsSection}
						description={section.description}
					>
						{section.fields.map((field) => (
							<SettingRow
								key={field.path.join(".")}
								title={field.title}
								description={field.description}
								border={field.border}
							>
								<RuntimeConfigurationControl
									field={field}
									configurationId={section.configurationId}
									customLabel={model.labels.custom}
									pleaseSelect={model.labels.pleaseSelect}
									onChange={(value) => model.actions.update(section.configurationId, field.path, value)}
								/>
							</SettingRow>
						))}
					</SettingSection>
				</div>
			))}
		</>
	);
}
