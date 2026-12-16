import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getAstraviaHomePath } from "@astravia/action-rpc";
import { atomicWriteJSON } from "@astravia/toolkit/atomic-write";
import type { Disposable } from "@astravia-org/capability-sdk";
import type {
	CustomVideoModelConfig,
	CustomVideoProviderInput,
	CustomVideoProviderSummary,
	VideoGenerationMode,
} from "../../preload/api-types/media.js";
import type { CredentialVault } from "../credentials/credential-vault.js";
import { getDesktopCredentialVault } from "../credentials/desktop-credential-vault.js";
import { getAppLogger } from "../logger.js";
import type { MediaArtifactStore } from "./media-artifact-store.js";
import type { MediaProviderRegistry } from "./media-provider-registry.js";
import { mediaServiceCredentialRef, redactMediaSecret, validateMediaServiceBaseUrl } from "./media-service-support.js";
import { createCustomVideoProvider, isVideoProtocolChoice } from "./video-protocols.js";

const CREDENTIAL_NAMESPACE = "video-providers";
const CREDENTIAL_NAME = "api-key";
const STORE_FILE_NAME = "custom-video-providers.json";
const MAX_PROVIDERS = 20;
const NAME_MAX_LENGTH = 64;
const MODEL_MAX_LENGTH = 128;
const log = getAppLogger("custom-video-providers");

const VIDEO_MODES: ReadonlySet<VideoGenerationMode> = new Set([
	"text-to-video",
	"image-to-video",
	"reference-to-video",
	"video-to-video",
]);

export type CustomVideoProviderEntry = {
	readonly id: string;
	readonly name: string;
	readonly baseUrl: string;
	readonly models: readonly CustomVideoModelConfig[];
};

export class CustomVideoProviderError extends Error {
	constructor(
		readonly code:
			| "invalid-name"
			| "invalid-base-url"
			| "invalid-model"
			| "invalid-protocol"
			| "invalid-capability"
			| "no-capability"
			| "api-key-required"
			| "not-found"
			| "too-many"
			| "secret-storage-unavailable",
		message: string,
	) {
		super(message);
		this.name = "CustomVideoProviderError";
	}
}

interface StoreFile {
	schemaVersion: 1;
	providers: CustomVideoProviderEntry[];
}

export interface CustomVideoProviderManagerOptions {
	readonly storePath?: string;
	readonly vault?: CredentialVault;
	readonly fetch: (url: string, init: RequestInit) => Promise<Response>;
}

function credentialRef(id: string) {
	return mediaServiceCredentialRef(CREDENTIAL_NAMESPACE, id, CREDENTIAL_NAME);
}

function normalizeBaseUrl(value: string): string {
	const checked = validateMediaServiceBaseUrl(value);
	if (!checked.ok) throw new CustomVideoProviderError("invalid-base-url", checked.message);
	return checked.url;
}

function parseModel(value: unknown): CustomVideoModelConfig | undefined {
	if (typeof value !== "object" || value === null) return undefined;
	const raw = value as Record<string, unknown>;
	if (typeof raw.modelId !== "string" || raw.modelId.trim().length === 0) return undefined;
	if (raw.modelId.trim().length > MODEL_MAX_LENGTH) return undefined;
	if (!isVideoProtocolChoice(raw.protocol)) return undefined;
	if (!Array.isArray(raw.modes) || raw.modes.length === 0) return undefined;
	if (
		!raw.modes.every(
			(mode): mode is VideoGenerationMode =>
				typeof mode === "string" && VIDEO_MODES.has(mode as VideoGenerationMode),
		)
	) {
		return undefined;
	}
	const stringArray = (candidate: unknown): readonly string[] | undefined =>
		Array.isArray(candidate) && candidate.length > 0 && candidate.every((item) => typeof item === "string")
			? (candidate as string[])
			: undefined;
	return {
		modelId: raw.modelId.trim(),
		...(typeof raw.displayName === "string" && raw.displayName.trim() ? { displayName: raw.displayName.trim() } : {}),
		protocol: raw.protocol,
		modes: [...new Set(raw.modes)],
		...(stringArray(raw.aspectRatios) ? { aspectRatios: stringArray(raw.aspectRatios) } : {}),
		...(stringArray(raw.resolutions) ? { resolutions: stringArray(raw.resolutions) } : {}),
		...(typeof raw.defaultResolution === "string" ? { defaultResolution: raw.defaultResolution } : {}),
		...(Array.isArray(raw.durationsSeconds)
			? {
					durationsSeconds: raw.durationsSeconds.filter(
						(item): item is number => typeof item === "number" && item > 0,
					),
				}
			: {}),
	};
}

export function parseCustomVideoModels(value: unknown): CustomVideoModelConfig[] {
	if (!Array.isArray(value) || value.length === 0 || value.length > 16) {
		throw new CustomVideoProviderError("invalid-model", "At least one video model is required");
	}
	const models = value.map(parseModel);
	if (models.some((model) => model === undefined)) {
		throw new CustomVideoProviderError("invalid-model", "Video model configuration is invalid");
	}
	return models as CustomVideoModelConfig[];
}

function parseEntry(value: unknown): CustomVideoProviderEntry | undefined {
	if (typeof value !== "object" || value === null) return undefined;
	const raw = value as Record<string, unknown>;
	if (typeof raw.id !== "string" || typeof raw.name !== "string" || typeof raw.baseUrl !== "string") return undefined;
	try {
		const models = parseCustomVideoModels(raw.models);
		return { id: raw.id, name: raw.name, baseUrl: raw.baseUrl, models };
	} catch {
		return undefined;
	}
}

export class CustomVideoProviderManager {
	private readonly storePath: string;
	private readonly vault: CredentialVault;
	private readonly registrations = new Map<string, Disposable>();
	private entries: CustomVideoProviderEntry[];

	constructor(
		private readonly registry: MediaProviderRegistry,
		private readonly artifacts: MediaArtifactStore,
		private readonly options: CustomVideoProviderManagerOptions,
	) {
		this.storePath = options.storePath ?? join(getAstraviaHomePath(), "desktop-app", STORE_FILE_NAME);
		this.vault = options.vault ?? getDesktopCredentialVault();
		this.entries = this.readStore();
		for (const entry of this.entries) this.register(entry);
	}

	list(): CustomVideoProviderSummary[] {
		return this.entries.map((entry) => ({ ...entry, hasApiKey: this.vault.has(credentialRef(entry.id)) }));
	}

	save(input: CustomVideoProviderInput): CustomVideoProviderSummary {
		const existing = input.id ? this.entries.find((entry) => entry.id === input.id) : undefined;
		if (input.id && !existing) throw new CustomVideoProviderError("not-found", "Video service was not found");
		if (!existing && this.entries.length >= MAX_PROVIDERS) {
			throw new CustomVideoProviderError("too-many", `At most ${MAX_PROVIDERS} custom video services are allowed`);
		}
		const name = input.name.trim();
		if (!name || name.length > NAME_MAX_LENGTH) {
			throw new CustomVideoProviderError("invalid-name", "Name is required (max 64 characters)");
		}
		const models = parseCustomVideoModels(input.models);
		if (!models.some((model) => model.modes.length > 0)) {
			throw new CustomVideoProviderError("no-capability", "Select at least one video generation mode");
		}
		const baseUrl = normalizeBaseUrl(input.baseUrl);
		const apiKey = input.apiKey?.trim() ?? "";
		const id = existing?.id ?? randomUUID();
		const originChanged = existing !== undefined && new URL(existing.baseUrl).origin !== new URL(baseUrl).origin;
		if (!apiKey && (!existing || originChanged || !this.vault.has(credentialRef(id)))) {
			throw new CustomVideoProviderError("api-key-required", "API key is required");
		}
		if (apiKey) {
			if (!this.vault.isAvailable()) {
				throw new CustomVideoProviderError(
					"secret-storage-unavailable",
					"Secure credential storage is unavailable on this system",
				);
			}
			this.vault.put(credentialRef(id), apiKey, { kind: "api-key", consumer: "custom-video-provider" });
		}
		const entry: CustomVideoProviderEntry = { id, name, baseUrl, models };
		this.entries = existing
			? this.entries.map((candidate) => (candidate.id === id ? entry : candidate))
			: [...this.entries, entry];
		this.writeStore();
		this.register(entry);
		return { ...entry, hasApiKey: true };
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

	private register(entry: CustomVideoProviderEntry): void {
		this.registrations.get(entry.id)?.dispose();
		try {
			this.registrations.set(
				entry.id,
				this.registry.registerProvider(
					createCustomVideoProvider(this.artifacts, entry, () => this.readApiKey(entry.id), this.options.fetch),
				),
			);
		} catch (error) {
			log.warn("自定义视频服务注册失败", {
				id: entry.id,
				error: redactMediaSecret(String(error), ""),
			});
		}
	}

	private readApiKey(id: string): string | undefined {
		try {
			return this.vault.get(credentialRef(id));
		} catch (error) {
			log.warn("自定义视频服务的 API Key 无法解密，将按未配置处理", {
				id,
				error: error instanceof Error ? error.message : String(error),
			});
			return undefined;
		}
	}

	private readStore(): CustomVideoProviderEntry[] {
		if (!existsSync(this.storePath)) return [];
		try {
			const parsed = JSON.parse(readFileSync(this.storePath, "utf8")) as { providers?: unknown };
			if (!Array.isArray(parsed.providers)) return [];
			return parsed.providers.flatMap((value) => {
				const entry = parseEntry(value);
				return entry ? [entry] : [];
			});
		} catch (error) {
			log.warn("自定义视频服务配置读取失败，按空列表处理", {
				error: error instanceof Error ? error.message : String(error),
			});
			return [];
		}
	}

	private writeStore(): void {
		const file: StoreFile = { schemaVersion: 1, providers: this.entries };
		atomicWriteJSON(this.storePath, file);
	}
}
