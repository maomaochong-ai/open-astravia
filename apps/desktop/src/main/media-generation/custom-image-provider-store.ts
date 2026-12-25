import { type ConfigRecord, migrateVersionedConfig } from "@astravia/toolkit/versioned-config";
import type { CustomImageModelConfig, CustomImageProviderConfig } from "./openai-compatible-image-provider.js";

/**
 * `custom-image-providers.json` 的结构与迁移。
 *
 * - v1：每条记录一个模型，能力标记挂在服务上（`model`、`supportsTextToImage`、`supportsImageToImage`）。
 * - v2：每条记录是一个服务，`models` 里每个模型各带能力标记。
 */
const SCHEMA_VERSION = 2;

export interface CustomImageProviderStoreFile {
	schemaVersion: typeof SCHEMA_VERSION;
	providers: readonly CustomImageProviderConfig[];
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined;
}

/** id 保持不变：默认模型设置和 CredentialVault 里的 key 都按它引用。 */
function migrateToModelList(config: ConfigRecord): ConfigRecord {
	const providers = Array.isArray(config.providers) ? config.providers : [];
	return {
		...config,
		providers: providers.map((value) => {
			const provider = asRecord(value);
			if (!provider) return value;
			const { model, supportsTextToImage, supportsImageToImage, ...service } = provider;
			return { ...service, models: [{ id: model, supportsTextToImage, supportsImageToImage }] };
		}),
	};
}

function parseModel(value: unknown): CustomImageModelConfig | undefined {
	const raw = asRecord(value);
	if (typeof raw?.id !== "string" || !raw.id) return undefined;
	const model = {
		id: raw.id,
		supportsTextToImage: raw.supportsTextToImage === true,
		supportsImageToImage: raw.supportsImageToImage === true,
	};
	return model.supportsTextToImage || model.supportsImageToImage ? model : undefined;
}

function parseProvider(value: unknown): CustomImageProviderConfig | undefined {
	const raw = asRecord(value);
	if (typeof raw?.id !== "string" || typeof raw.name !== "string" || typeof raw.baseUrl !== "string") return undefined;
	const models = new Map<string, CustomImageModelConfig>();
	for (const entry of Array.isArray(raw.models) ? raw.models : []) {
		const model = parseModel(entry);
		if (model && !models.has(model.id)) models.set(model.id, model);
	}
	if (models.size === 0) return undefined;
	return { id: raw.id, name: raw.name, baseUrl: raw.baseUrl, models: [...models.values()] };
}

export function parseCustomImageProviderStore(value: unknown): CustomImageProviderConfig[] {
	const { config } = migrateVersionedConfig(value, {
		currentVersion: SCHEMA_VERSION,
		migrations: [{ fromVersion: 1, toVersion: 2, migrate: migrateToModelList }],
	});
	if (!Array.isArray(config.providers)) return [];
	return config.providers.flatMap((entry) => parseProvider(entry) ?? []);
}

export function serializeCustomImageProviderStore(
	providers: readonly CustomImageProviderConfig[],
): CustomImageProviderStoreFile {
	return { schemaVersion: SCHEMA_VERSION, providers };
}
