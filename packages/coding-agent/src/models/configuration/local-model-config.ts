import type { Api, Model } from "@astravia/ai";
import { Value } from "@sinclair/typebox/value";
import {
	type CodingAgentConfigurationValueResolver,
	literalCodingAgentConfigurationValueResolver,
} from "../../runtime-contracts/configuration-runtime.js";
import type { LocalModelConfigIssue } from "../model-contracts.js";
import { type ModelOverride, type ModelsConfig, ProviderModelConfigSchema } from "./model-config-schema.js";
import { mergeCompat, type ProviderOverride } from "./model-merge.js";

export interface LocalModelConfigResult {
	readonly models: readonly Model<Api>[];
	readonly overrides: ReadonlyMap<string, ProviderOverride>;
	readonly modelOverrides: ReadonlyMap<string, ReadonlyMap<string, ModelOverride>>;
	readonly apiKeys: ReadonlyMap<string, string>;
	readonly providerNames: ReadonlySet<string>;
	readonly error: string | undefined;
	readonly issues: readonly LocalModelConfigIssue[];
}

export interface ModelConfigFileSource {
	exists(path: string): boolean;
	read(path: string): string;
}

const API_TYPE_ALIASES: Readonly<Record<string, string>> = {
	anthropic: "anthropic-messages",
	openai: "openai-completions",
};

export function loadLocalModelConfig(
	path: string | undefined,
	fileSource: ModelConfigFileSource | undefined,
	configurationValueResolver: CodingAgentConfigurationValueResolver = literalCodingAgentConfigurationValueResolver,
	runtimeApiKey: (provider: string) => string | undefined = () => undefined,
): LocalModelConfigResult {
	if (!path || !fileSource?.exists(path)) return emptyResult();
	try {
		const parsed: unknown = JSON.parse(fileSource.read(path));
		stripRetiredFields(parsed);
		if (!isPlainObject(parsed)) {
			const message = "Invalid models.json schema: root must be a JSON object.";
			return emptyResult(`${message}\n\nFile: ${path}`, [{ scope: "file", message, filePath: path }]);
		}
		const rawProviders = parsed.providers;
		if (!isPlainObject(rawProviders)) {
			const message = 'Invalid models.json schema: "providers" must be an object.';
			return emptyResult(`${message}\n\nFile: ${path}`, [{ scope: "file", message, filePath: path }]);
		}

		// 按服务商独立校验与加载：单条配置损坏只跳过自己，不连坐其他合法服务商；
		// 显式停用的服务商不参与运行，跳过校验以避免历史脏数据制造噪音或误伤启用项。
		const validProviders: ModelsConfig["providers"] = {};
		const issues: LocalModelConfigIssue[] = [];
		for (const [name, rawProvider] of Object.entries(rawProviders)) {
			if (!isPlainObject(rawProvider)) {
				issues.push({
					scope: "provider",
					provider: name,
					message: "Expected provider configuration to be an object.",
					filePath: path,
				});
				continue;
			}
			if (rawProvider.disabled === true) continue;
			if (!Value.Check(ProviderModelConfigSchema, rawProvider)) {
				const details = formatSchemaErrors(rawProvider);
				issues.push({
					scope: "provider",
					provider: name,
					message: details,
					filePath: path,
				});
				continue;
			}
			const provider = rawProvider as ModelsConfig["providers"][string];
			try {
				validateProvider(name, provider);
			} catch (error) {
				issues.push({
					scope: "provider",
					provider: name,
					message: error instanceof Error ? error.message : String(error),
					filePath: path,
				});
				continue;
			}
			validProviders[name] = provider;
		}

		const validConfig: ModelsConfig = { providers: validProviders };
		const overrides = new Map<string, ProviderOverride>();
		const modelOverrides = new Map<string, ReadonlyMap<string, ModelOverride>>();
		const apiKeys = new Map<string, string>();
		for (const [providerName, provider] of Object.entries(validConfig.providers)) {
			if (provider.baseUrl || provider.headers || provider.apiKey || provider.contextManagement) {
				overrides.set(providerName, {
					baseUrl: provider.baseUrl,
					headers: provider.headers,
					apiKey: provider.apiKey,
					contextManagement: provider.contextManagement,
				});
			}
			if (provider.apiKey) apiKeys.set(providerName, provider.apiKey);
			if (provider.modelOverrides) {
				modelOverrides.set(providerName, new Map(Object.entries(provider.modelOverrides)));
			}
		}
		const error =
			issues.length > 0
				? `Some providers in models.json were skipped:\n${issues.map((issue) => `  - ${formatIssueLine(issue)}`).join("\n")}\n\nFile: ${path}`
				: undefined;
		const parsedModels = parseModels(validConfig, configurationValueResolver, runtimeApiKey);
		return {
			models: parsedModels.models,
			overrides,
			modelOverrides,
			apiKeys,
			providerNames: parsedModels.providerNames,
			error,
			issues,
		};
	} catch (error) {
		if (error instanceof SyntaxError) {
			const message = `Failed to parse models.json: ${error.message}`;
			return emptyResult(`${message}\n\nFile: ${path}`, [{ scope: "file", message, filePath: path }]);
		}
		const message = `Failed to load models.json: ${error instanceof Error ? error.message : String(error)}`;
		return emptyResult(`${message}\n\nFile: ${path}`, [{ scope: "file", message, filePath: path }]);
	}
}

function parseModels(
	config: ModelsConfig,
	configurationValueResolver: CodingAgentConfigurationValueResolver,
	runtimeApiKey: (provider: string) => string | undefined,
): { models: Model<Api>[]; providerNames: Set<string> } {
	const models: Model<Api>[] = [];
	const providerNames = new Set<string>();
	for (const [providerName, provider] of Object.entries(config.providers)) {
		const definitions = provider.models ?? [];
		if (definitions.length === 0) continue;
		providerNames.add(providerName);
		for (const definition of definitions) {
			const rawApi = definition.api || provider.api;
			if (!rawApi) continue;
			const providerHeaders = configurationValueResolver.resolveHeaders(provider.headers);
			const modelHeaders = configurationValueResolver.resolveHeaders(definition.headers);
			let headers = providerHeaders || modelHeaders ? { ...providerHeaders, ...modelHeaders } : undefined;
			if (provider.authHeader) {
				// 与请求时取密钥的顺序一致：宿主注入的优先。桌面端把密钥迁进安全存储后
				// models.json 里只剩 credentialRef，只认 provider.apiKey 会让认证头被静默跳过，
				// 只认 Bearer 的中转网关就一直 401。
				const key =
					runtimeApiKey(providerName) ??
					(provider.apiKey ? configurationValueResolver.resolve(provider.apiKey) : undefined);
				if (key) headers = { ...headers, Authorization: `Bearer ${key}` };
			}
			models.push({
				id: definition.id,
				name: definition.name ?? definition.id,
				api: (API_TYPE_ALIASES[rawApi] ?? rawApi) as Api,
				provider: providerName,
				baseUrl: (definition.baseUrl ?? provider.baseUrl) as string,
				reasoning: definition.reasoning ?? Boolean(definition.reasoningLevels?.length),
				...(definition.reasoningLevels === undefined ? {} : { reasoningLevels: [...definition.reasoningLevels] }),
				...(definition.defaultReasoningLevel === undefined
					? {}
					: { defaultReasoningLevel: definition.defaultReasoningLevel }),
				input: definition.input ?? ["text"],
				cost: definition.cost ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
				contextWindow: definition.contextWindow ?? 128_000,
				...(definition.maxTokens === undefined ? {} : { maxTokens: definition.maxTokens }),
				headers,
				...(provider.contextManagement === undefined ? {} : { contextManagement: provider.contextManagement }),
				compat: mergeCompat(provider.compat, definition.compat),
			});
		}
	}
	return { models, providerNames };
}

function validateProvider(name: string, provider: ModelsConfig["providers"][string]): void {
	const models = provider.models ?? [];
	const hasModelOverrides = provider.modelOverrides && Object.keys(provider.modelOverrides).length > 0;
	if (models.length === 0 && !provider.baseUrl && !hasModelOverrides) {
		throw new Error(`Provider ${name}: must specify "baseUrl", "modelOverrides", or "models".`);
	}
	if (models.length > 0 && !provider.baseUrl && models.some((model) => !model.baseUrl)) {
		throw new Error(`Provider ${name}: "baseUrl" is required when defining custom models.`);
	}
	for (const model of models) {
		if (!provider.api && !model.api) {
			throw new Error(`Provider ${name}, model ${model.id}: no "api" specified. Set at provider or model level.`);
		}
		if (!model.id) throw new Error(`Provider ${name}: model missing "id"`);
		if (model.contextWindow !== undefined && model.contextWindow <= 0) {
			throw new Error(`Provider ${name}, model ${model.id}: invalid contextWindow`);
		}
		if (model.maxTokens !== undefined && model.maxTokens <= 0) {
			throw new Error(`Provider ${name}, model ${model.id}: invalid maxTokens`);
		}
	}
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function formatSchemaErrors(rawProvider: Record<string, unknown>): string {
	const details = [...Value.Errors(ProviderModelConfigSchema, rawProvider)]
		.map((error) => {
			const fieldPath = error.path ? error.path.replace(/^\//, "") : "provider";
			return `${fieldPath}: ${error.message}`;
		})
		.filter((line, index, list) => list.indexOf(line) === index);
	return details.length > 0 ? details.join("; ") : "Unknown schema error";
}

function formatIssueLine(issue: LocalModelConfigIssue): string {
	if (issue.scope === "file") return issue.message;
	return issue.message.startsWith(`Provider ${issue.provider}`)
		? issue.message
		: `Provider ${issue.provider}: ${issue.message}`;
}

function stripRetiredFields(value: unknown): void {
	if (!value || typeof value !== "object") return;
	const record = value as Record<string, unknown>;
	delete record.peripheralModel;
	delete record.peripheralModelReasoningLevel;
}

function emptyResult(error?: string, issues: readonly LocalModelConfigIssue[] = []): LocalModelConfigResult {
	return {
		models: [],
		overrides: new Map(),
		modelOverrides: new Map(),
		apiKeys: new Map(),
		providerNames: new Set(),
		error,
		issues,
	};
}
