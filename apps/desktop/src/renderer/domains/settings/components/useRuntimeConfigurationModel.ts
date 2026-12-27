import type {
	RuntimeConfigurationJsonObject,
	RuntimeConfigurationJsonValue,
} from "@astravia/runtime-core/configuration";
import type { DesktopRuntimeConfigurationCatalog } from "@preload/api";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { recordSettingsUsage } from "./recordSettingsUsage";

interface RuntimeFieldSchema {
	readonly type: "boolean" | "number" | "integer" | "string" | "enum";
	readonly enum?: readonly string[];
	readonly minimum?: number;
	readonly maximum?: number;
}

export interface RuntimeConfigurationFieldModel {
	border: boolean;
	description?: string;
	path: readonly string[];
	schema: RuntimeFieldSchema;
	title: string;
	value: RuntimeConfigurationJsonValue | undefined;
	control?: "ocr-provider-select";
	options?: readonly { value: string; label: string }[];
}

export interface RuntimeConfigurationSectionModel {
	configurationId: string;
	description?: string;
	fields: RuntimeConfigurationFieldModel[];
	title: string;
}

export interface RuntimeConfigurationModel {
	actions: {
		update: (configurationId: string, path: readonly string[], value: RuntimeConfigurationJsonValue) => void;
	};
	labels: {
		custom: string;
		pleaseSelect: string;
		localProvider: string;
		remoteProvider: string;
		unavailableProvider: string;
	};
	sections: RuntimeConfigurationSectionModel[];
}

/**
 * 内置运行时配置（包括上下文压缩、图片处理与 OCR）的读写模型。
 *
 * 插件配置不在此列：插件自己渲染配置界面并持久化。
 */
/** 配置定义的 `presentation.group` 取这个值时，只出现在「实验性功能」页，不出现在 Agent 配置页。 */
const EXPERIMENTAL_PRESENTATION_GROUP = "experimental";

const SWARM_PRESENTATION_GROUP = "swarm";

function entriesForScope(
	catalog: DesktopRuntimeConfigurationCatalog | undefined,
	scope: "agent" | "experimental" | "swarm",
): DesktopRuntimeConfigurationCatalog["entries"] {
	return (catalog?.entries ?? []).filter((entry) => {
		const group = asRecord(entry.descriptor.presentation)?.group;
		if (scope === "experimental") return group === EXPERIMENTAL_PRESENTATION_GROUP;
		if (scope === "swarm") return group === SWARM_PRESENTATION_GROUP;
		return group !== EXPERIMENTAL_PRESENTATION_GROUP && group !== SWARM_PRESENTATION_GROUP;
	});
}

export function useRuntimeConfigurationModel(
	scope: "agent" | "experimental" | "swarm" = "agent",
): RuntimeConfigurationModel {
	const { t } = useTranslation("settings");
	const [catalog, setCatalog] = useState<DesktopRuntimeConfigurationCatalog>();
	const translate = useCallback(
		(key: string, defaultValue: string): string => String(t(key as never, { defaultValue } as never)),
		[t],
	);

	useEffect(() => {
		let cancelled = false;
		const load = async (): Promise<void> => {
			const next = await window.astravia.runtimeConfiguration.list();
			if (!cancelled) setCatalog(next);
		};
		void load();
		const unsubscribe = window.astravia.runtimeConfiguration.onChanged(() => void load());
		const unsubscribeProviders = window.astravia.plugins.onOcrProvidersChanged(() => void load());
		return () => {
			cancelled = true;
			unsubscribe();
			unsubscribeProviders();
		};
	}, []);

	const update = (configurationId: string, path: readonly string[], value: RuntimeConfigurationJsonValue): void => {
		setCatalog((current) => (current ? patchCatalog(current, configurationId, path, value) : current));
		void window.astravia.runtimeConfiguration
			.set(configurationId, setAtPath({}, path, value))
			.then(setCatalog, () => {
				void window.astravia.runtimeConfiguration.list().then(setCatalog);
			});
		recordSettingsUsage({
			tab: "agent",
			action: "changed",
			target: "runtime-configuration",
			value: configurationId,
		});
	};

	const sections = useMemo(
		() =>
			entriesForScope(catalog, scope).map((entry): RuntimeConfigurationSectionModel => {
				const presentation = asRecord(entry.descriptor.presentation);
				const controls = asRecord(presentation?.controls);
				const providerOptions = parseProviderOptions(presentation?.providers, entry.value.defaultProviderId, {
					local: t("runtimeConfiguration.provider.local"),
					remote: t("runtimeConfiguration.provider.remote"),
					unavailable: t("runtimeConfiguration.provider.unavailable"),
				});
				const fields = schemaFields(entry.descriptor.schema, entry.value).map((field) => ({
					...field,
					...(entry.configurationId === "astravia.ocr" && field.schema.type === "enum" && field.schema.enum
						? {
								options: field.schema.enum.map((option) => ({
									value: option,
									label: translate(
										`runtimeConfiguration.fields.${field.path.join(".")}.options.${option}`,
										option,
									),
								})),
							}
						: {}),
					...(field.path.length === 1 && controlKind(controls?.[field.path[0]]) === "ocr-provider-select"
						? { control: "ocr-provider-select" as const, options: providerOptions }
						: {}),
					title: translate(`runtimeConfiguration.fields.${field.path.join(".")}.title`, field.path.at(-1) ?? ""),
					description:
						translate(`runtimeConfiguration.fields.${field.path.join(".")}.description`, "") || undefined,
				}));
				return {
					configurationId: entry.configurationId,
					title: translate(
						`runtimeConfiguration.configurations.${entry.configurationId}.title`,
						entry.descriptor.title,
					),
					description:
						translate(
							`runtimeConfiguration.configurations.${entry.configurationId}.description`,
							entry.descriptor.description ?? "",
						) || undefined,
					fields: fields.map((field, index) => ({ ...field, border: index < fields.length - 1 })),
				};
			}),
		[catalog, scope, t, translate],
	);

	return {
		actions: { update },
		labels: {
			custom: t("runtimeConfiguration.custom"),
			pleaseSelect: t("pleaseSelect"),
			localProvider: t("runtimeConfiguration.provider.local"),
			remoteProvider: t("runtimeConfiguration.provider.remote"),
			unavailableProvider: t("runtimeConfiguration.provider.unavailable"),
		},
		sections,
	};
}

function controlKind(value: unknown): string | undefined {
	return asRecord(value)?.kind as string | undefined;
}

function parseProviderOptions(
	value: unknown,
	selected: RuntimeConfigurationJsonValue | undefined,
	labels: { local: string; remote: string; unavailable: string },
): readonly { value: string; label: string }[] {
	const options = Array.isArray(value)
		? value.flatMap((item) => {
				const provider = asRecord(item);
				if (!provider || typeof provider.id !== "string" || typeof provider.displayName !== "string") return [];
				const location = provider.processing === "remote" ? labels.remote : labels.local;
				const status = provider.status === "ready" ? "" : ` · ${labels.unavailable}`;
				return [{ value: provider.id, label: `${provider.displayName} · ${location}${status}` }];
			})
		: [];
	if (typeof selected === "string" && !options.some((option) => option.value === selected)) {
		return [{ value: selected, label: `${selected} · ${labels.unavailable}` }, ...options];
	}
	return options;
}

function schemaFields(
	schema: RuntimeConfigurationJsonObject,
	value: RuntimeConfigurationJsonObject,
	prefix: readonly string[] = [],
): Omit<RuntimeConfigurationFieldModel, "border" | "title">[] {
	const properties = asRecord(schema.properties);
	if (!properties) return [];
	const result: Omit<RuntimeConfigurationFieldModel, "border" | "title">[] = [];
	for (const [key, rawFieldSchema] of Object.entries(properties)) {
		const fieldSchema = asRecord(rawFieldSchema);
		if (!fieldSchema) continue;
		const path = [...prefix, key];
		const fieldValue = valueAt(value, [key]);
		const objectValue = asRecord(fieldValue);
		if (fieldSchema.type === "object" && objectValue) {
			result.push(...schemaFields(fieldSchema, objectValue, path));
			continue;
		}
		const type = typeof fieldSchema.type === "string" ? fieldSchema.type : "string";
		if (!isFieldType(type)) continue;
		const enumValues = stringArray(fieldSchema.enum);
		result.push({
			path,
			schema: {
				type,
				...(enumValues ? { enum: enumValues } : {}),
				...(typeof fieldSchema.minimum === "number" ? { minimum: fieldSchema.minimum } : {}),
				...(typeof fieldSchema.maximum === "number" ? { maximum: fieldSchema.maximum } : {}),
			},
			value: fieldValue,
		});
	}
	return result;
}

function patchCatalog(
	catalog: DesktopRuntimeConfigurationCatalog,
	configurationId: string,
	path: readonly string[],
	value: RuntimeConfigurationJsonValue,
): DesktopRuntimeConfigurationCatalog {
	return {
		...catalog,
		entries: catalog.entries.map((entry) =>
			entry.configurationId === configurationId ? { ...entry, value: setAtPath(entry.value, path, value) } : entry,
		),
	};
}

function setAtPath(
	root: RuntimeConfigurationJsonObject,
	path: readonly string[],
	value: RuntimeConfigurationJsonValue,
): RuntimeConfigurationJsonObject {
	const [head, ...tail] = path;
	if (!head) return root;
	return { ...root, [head]: tail.length === 0 ? value : setAtPath(asRecord(root[head]) ?? {}, tail, value) };
}

function valueAt(
	root: RuntimeConfigurationJsonObject,
	path: readonly string[],
): RuntimeConfigurationJsonValue | undefined {
	let current: RuntimeConfigurationJsonValue = root;
	for (const key of path) {
		const object = asRecord(current);
		if (!object) return undefined;
		current = object[key];
		if (current === undefined) return undefined;
	}
	return current;
}

function asRecord(value: unknown): RuntimeConfigurationJsonObject | undefined {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as RuntimeConfigurationJsonObject)
		: undefined;
}

function stringArray(value: unknown): readonly string[] | undefined {
	return Array.isArray(value) && value.every((item) => typeof item === "string") ? value : undefined;
}

function isFieldType(value: string): value is RuntimeFieldSchema["type"] {
	return ["boolean", "number", "integer", "string", "enum"].includes(value);
}
