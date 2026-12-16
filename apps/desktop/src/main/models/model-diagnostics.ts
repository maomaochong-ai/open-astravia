import type { LocalModelConfigIssue } from "@astravia/coding-agent/host-services";
import type { ModelConfigIssue, ModelsDiagnosticsSnapshot } from "../../preload/api-types/models.js";
import { getOrCreateSharedModelRuntime } from "../agent-runtime/host-services.js";
import { getModelsConfigPath, type ModelsConfig, readModelsConfigFileSync } from "./model-settings-service.js";

export interface ModelsDiagnosticsProviderSummary {
	readonly id: string;
	readonly api?: string;
	readonly source?: "template" | "magpie";
	readonly disabled: boolean;
	readonly hasBaseUrl: boolean;
	readonly hasCredentials: boolean;
	readonly modelCount: number;
}

export interface ModelsDiagnosticsReport extends ModelsDiagnosticsSnapshot {
	readonly modelsJsonPath: string;
	readonly providers: readonly ModelsDiagnosticsProviderSummary[];
}

export function buildModelsDiagnosticsSnapshot(input: {
	readonly availableModelCount: number;
	readonly config: ModelsConfig | null;
	readonly issues: readonly LocalModelConfigIssue[];
}): ModelsDiagnosticsSnapshot {
	const providers = input.config ? Object.values(input.config.providers) : [];
	return {
		availableModelCount: input.availableModelCount,
		configuredProviderCount: providers.length,
		enabledProviderCount: providers.filter((provider) => !provider.disabled).length,
		issues: input.issues.map(toPublicIssue),
	};
}

/** 供诊断包导出的脱敏摘要：只含结构与校验结果，绝不输出任何 API Key、凭据引用或请求头值。 */
export function buildModelsDiagnosticsReport(input: {
	readonly modelsJsonPath: string;
	readonly availableModelCount: number;
	readonly config: ModelsConfig | null;
	readonly issues: readonly LocalModelConfigIssue[];
}): ModelsDiagnosticsReport {
	const snapshot = buildModelsDiagnosticsSnapshot(input);
	const providers: ModelsDiagnosticsProviderSummary[] = input.config
		? Object.entries(input.config.providers).map(([id, provider]) => ({
				id,
				...(provider.api === undefined ? {} : { api: provider.api }),
				...(provider.source === undefined ? {} : { source: provider.source }),
				disabled: Boolean(provider.disabled),
				hasBaseUrl: Boolean(provider.baseUrl?.trim()),
				hasCredentials: Boolean(provider.apiKey || provider.credentialRef),
				modelCount: Array.isArray(provider.models) ? provider.models.length : 0,
			}))
		: [];
	return {
		...snapshot,
		modelsJsonPath: input.modelsJsonPath,
		providers,
	};
}

export function getDesktopModelsDiagnostics(): ModelsDiagnosticsSnapshot {
	const runtime = getOrCreateSharedModelRuntime();
	return buildModelsDiagnosticsSnapshot({
		availableModelCount: runtime.getAvailable().length,
		config: readModelsConfigFileSync(),
		issues: runtime.getLoadIssues(),
	});
}

export function getDesktopModelsDiagnosticsReport(): ModelsDiagnosticsReport {
	const runtime = getOrCreateSharedModelRuntime();
	return buildModelsDiagnosticsReport({
		modelsJsonPath: getModelsConfigPath(),
		availableModelCount: runtime.getAvailable().length,
		config: readModelsConfigFileSync(),
		issues: runtime.getLoadIssues(),
	});
}

function toPublicIssue(issue: LocalModelConfigIssue): ModelConfigIssue {
	return issue.scope === "provider"
		? { scope: "provider", provider: issue.provider, message: issue.message }
		: { scope: "file", message: issue.message };
}
