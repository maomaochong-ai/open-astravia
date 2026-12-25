import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getAstraviaHomePath } from "@astravia/action-rpc";
import { atomicWriteJSON } from "@astravia/toolkit/atomic-write";
import type { Disposable } from "@astravia-org/capability-sdk";
import type { CustomImageModelsRequest, CustomImageModelsResult } from "../../preload/api-types/media.js";
import type { CredentialVault } from "../credentials/credential-vault.js";
import { getDesktopCredentialVault } from "../credentials/desktop-credential-vault.js";
import { getAppLogger } from "../logger.js";
import { parseCustomImageProviderStore, serializeCustomImageProviderStore } from "./custom-image-provider-store.js";
import { fetchCustomImageModels } from "./fetch-custom-image-models.js";
import type { MediaArtifactStore } from "./media-artifact-store.js";
import type { MediaProviderRegistry } from "./media-provider-registry.js";
import { validateMediaServiceBaseUrl } from "./media-service-support.js";
import {
	type CustomImageFetch,
	type CustomImageModelConfig,
	type CustomImageProviderConfig,
	createOpenAiCompatibleImageProvider,
} from "./openai-compatible-image-provider.js";

/**
 * 自定义「OpenAI 兼容」图片服务的持久化与注册。
 *
 * - 非机密字段（名称、Base URL、模型名、能力开关）存
 *   `~/.astravia/desktop-app/custom-image-providers.json`。
 * - API Key 只进 CredentialVault（Electron safeStorage 加密），命名空间 `image-providers`；
 *   永远不写进上面的 JSON、不经 `desktop-config.json`、不回传给渲染进程（列表只给 `hasApiKey`）。
 */

const CREDENTIAL_NAMESPACE = "image-providers";
const CREDENTIAL_NAME = "api-key";
const STORE_FILE_NAME = "custom-image-providers.json";
const MAX_PROVIDERS = 20;
const NAME_MAX_LENGTH = 64;
const MODEL_MAX_LENGTH = 128;
const MAX_MODELS = 200;
const log = getAppLogger("custom-image-providers");

export type CustomImageProviderEntry = CustomImageProviderConfig;

export interface CustomImageProviderSummary extends CustomImageProviderEntry {
	readonly hasApiKey: boolean;
}

export interface CustomImageProviderInput {
	/** 缺省表示新增。 */
	readonly id?: string;
	readonly name: string;
	readonly baseUrl: string;
	readonly models: readonly CustomImageModelConfig[];
	/** 编辑时留空表示沿用已存的 key；新增时必填。 */
	readonly apiKey?: string;
}

export class CustomImageProviderError extends Error {
	constructor(
		readonly code:
			| "invalid-name"
			| "invalid-base-url"
			| "invalid-model"
			| "no-capability"
			| "api-key-required"
			| "not-found"
			| "too-many"
			| "secret-storage-unavailable",
		message: string,
	) {
		super(message);
		this.name = "CustomImageProviderError";
	}
}

export interface CustomImageProviderManagerOptions {
	readonly storePath?: string;
	readonly vault?: CredentialVault;
	readonly fetch: CustomImageFetch;
}

function credentialRef(id: string) {
	return { namespace: CREDENTIAL_NAMESPACE, ownerId: id, name: CREDENTIAL_NAME };
}

function normalizeModels(models: readonly CustomImageModelConfig[]): CustomImageModelConfig[] {
	if (models.length === 0) {
		throw new CustomImageProviderError("invalid-model", "At least one model is required");
	}
	if (models.length > MAX_MODELS) {
		throw new CustomImageProviderError("too-many", `At most ${MAX_MODELS} models are allowed per image service`);
	}
	const seen = new Set<string>();
	return models.map((model) => {
		const id = model.id.trim();
		if (!id || id.length > MODEL_MAX_LENGTH) {
			throw new CustomImageProviderError("invalid-model", "Model name is required (max 128 characters)");
		}
		if (seen.has(id)) throw new CustomImageProviderError("invalid-model", `Model is listed twice: ${id}`);
		seen.add(id);
		if (!model.supportsTextToImage && !model.supportsImageToImage) {
			throw new CustomImageProviderError(
				"no-capability",
				`Select at least one of text-to-image or image-to-image for ${id}`,
			);
		}
		return {
			id,
			supportsTextToImage: model.supportsTextToImage,
			supportsImageToImage: model.supportsImageToImage,
		};
	});
}

function normalizeBaseUrl(value: string): string {
	const checked = validateMediaServiceBaseUrl(value);
	if (!checked.ok) throw new CustomImageProviderError("invalid-base-url", checked.message);
	return checked.url;
}

export class CustomImageProviderManager {
	private readonly storePath: string;
	private readonly vault: CredentialVault;
	private readonly registrations = new Map<string, Disposable>();
	private entries: CustomImageProviderEntry[];

	constructor(
		private readonly registry: MediaProviderRegistry,
		private readonly artifacts: MediaArtifactStore,
		private readonly options: CustomImageProviderManagerOptions,
	) {
		this.storePath = options.storePath ?? join(getAstraviaHomePath(), "desktop-app", STORE_FILE_NAME);
		this.vault = options.vault ?? getDesktopCredentialVault();
		this.entries = this.readStore();
		for (const entry of this.entries) this.register(entry);
	}

	list(): CustomImageProviderSummary[] {
		return this.entries.map((entry) => ({ ...entry, hasApiKey: this.vault.has(credentialRef(entry.id)) }));
	}

	save(input: CustomImageProviderInput): CustomImageProviderSummary {
		const existing = input.id ? this.entries.find((entry) => entry.id === input.id) : undefined;
		if (input.id && !existing) throw new CustomImageProviderError("not-found", "Image service was not found");
		if (!existing && this.entries.length >= MAX_PROVIDERS) {
			throw new CustomImageProviderError("too-many", `At most ${MAX_PROVIDERS} custom image services are allowed`);
		}
		const name = input.name.trim();
		if (!name || name.length > NAME_MAX_LENGTH) {
			throw new CustomImageProviderError("invalid-name", "Name is required (max 64 characters)");
		}
		const models = normalizeModels(input.models);
		const baseUrl = normalizeBaseUrl(input.baseUrl);
		const apiKey = input.apiKey?.trim() ?? "";
		const id = existing?.id ?? randomUUID();
		// 换了主机后沿用旧 key，等于把 key 悄悄发给另一个服务；要求重新输入。
		const originChanged = existing !== undefined && new URL(existing.baseUrl).origin !== new URL(baseUrl).origin;
		if (!apiKey && (!existing || originChanged || !this.vault.has(credentialRef(id)))) {
			throw new CustomImageProviderError("api-key-required", "API key is required");
		}
		if (apiKey) {
			if (!this.vault.isAvailable()) {
				throw new CustomImageProviderError(
					"secret-storage-unavailable",
					"Secure credential storage is unavailable on this system",
				);
			}
			this.vault.put(credentialRef(id), apiKey, { kind: "api-key", consumer: "custom-image-provider" });
		}
		const entry: CustomImageProviderEntry = { id, name, baseUrl, models };
		this.entries = existing
			? this.entries.map((candidate) => (candidate.id === id ? entry : candidate))
			: [...this.entries, entry];
		this.writeStore();
		this.register(entry);
		return { ...entry, hasApiKey: true };
	}

	/** 用表单里尚未保存的内容拉取模型列表；失败以结果返回，便于界面说明原因。 */
	async fetchModels(request: CustomImageModelsRequest): Promise<CustomImageModelsResult> {
		let baseUrl: string;
		try {
			baseUrl = normalizeBaseUrl(request.baseUrl);
		} catch {
			return { ok: false, reason: "invalid-base-url" };
		}
		const apiKey = request.apiKey?.trim() || this.storedApiKeyFor(request.id, baseUrl);
		if (!apiKey) return { ok: false, reason: "api-key-required" };
		return fetchCustomImageModels(this.options.fetch, baseUrl, apiKey);
	}

	remove(id: string): void {
		if (!this.entries.some((entry) => entry.id === id)) return;
		this.registrations.get(id)?.dispose();
		this.registrations.delete(id);
		this.entries = this.entries.filter((entry) => entry.id !== id);
		this.writeStore();
		this.vault.remove(credentialRef(id));
	}

	dispose(): void {
		for (const registration of this.registrations.values()) registration.dispose();
		this.registrations.clear();
	}

	private register(entry: CustomImageProviderEntry): void {
		this.registrations.get(entry.id)?.dispose();
		try {
			this.registrations.set(
				entry.id,
				this.registry.registerProvider(
					createOpenAiCompatibleImageProvider(
						this.artifacts,
						entry,
						() => this.readApiKey(entry.id),
						this.options.fetch,
					),
				),
			);
		} catch (error) {
			log.warn("自定义图片服务注册失败", {
				id: entry.id,
				error: error instanceof Error ? error.message : String(error),
			});
		}
	}

	/** 与 `save` 同一条规则：主机变了就不沿用旧 key，避免把它发给另一个服务。 */
	private storedApiKeyFor(id: string | undefined, baseUrl: string): string | undefined {
		const entry = this.entries.find((candidate) => candidate.id === id);
		if (!entry || new URL(entry.baseUrl).origin !== new URL(baseUrl).origin) return undefined;
		return this.readApiKey(entry.id);
	}

	private readApiKey(id: string): string | undefined {
		try {
			return this.vault.get(credentialRef(id));
		} catch (error) {
			// 只记录原因，不记录任何密文或明文。
			log.warn("自定义图片服务的 API Key 无法解密，将按未配置处理", {
				id,
				error: error instanceof Error ? error.message : String(error),
			});
			return undefined;
		}
	}

	private readStore(): CustomImageProviderEntry[] {
		if (!existsSync(this.storePath)) return [];
		try {
			return parseCustomImageProviderStore(JSON.parse(readFileSync(this.storePath, "utf8")));
		} catch (error) {
			log.warn("自定义图片服务配置读取失败，按空列表处理", {
				error: error instanceof Error ? error.message : String(error),
			});
			return [];
		}
	}

	private writeStore(): void {
		atomicWriteJSON(this.storePath, serializeCustomImageProviderStore(this.entries));
	}
}
