// Shared Desktop host services used by the production Agent Runtime composition.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getAgentDir } from "@astravia/coding-agent/config";
import {
	AuthStorage,
	type CodingAgentAuthRuntime,
	type CodingAgentModelRuntime,
	createCodingAgentModelRuntime,
	SettingsRuntime,
} from "@astravia/coding-agent/host-services";
import { resolveProjectSettingsPath } from "@astravia/runtime-desktop";
import {
	NodeScopedTextStorage,
	NodeTransactionalTextStorage,
	nodeConfigurationValueResolver,
	nodeSyncTextFileSource,
} from "@astravia/runtime-node/host";
import { DEFAULT_SERVER_URL } from "../constants.js";
import { getAppLogger } from "../logger.js";
import { getDesktopModelCredentialStore, type ModelCredentialStore } from "../models/model-credential-store.js";
import { readModelsConfigSync } from "../models/model-settings-service.js";

const modelsLog = getAppLogger("models");

let sharedModelRuntime: CodingAgentModelRuntime | undefined;
let sharedModelAuth: CodingAgentAuthRuntime | undefined;
let syncedCredentialProviderIds = new Set<string>();

export function getOrCreateSharedModelRuntime(): CodingAgentModelRuntime {
	if (sharedModelRuntime) return sharedModelRuntime;
	const agentDir = getAgentDir();
	const authStorage = AuthStorage.fromStorage(new NodeTransactionalTextStorage(join(agentDir, "auth.json")), {
		configurationValueResolver: nodeConfigurationValueResolver,
	});
	sharedModelAuth = authStorage;
	syncSharedModelRuntimeCredentials(getDesktopModelCredentialStore(), readModelsConfigSync().providers);
	const runtime = createCodingAgentModelRuntime(authStorage, {
		modelsJsonPath: join(agentDir, "models.json"),
		configFileSource: nodeSyncTextFileSource,
		configurationValueResolver: nodeConfigurationValueResolver,
	});
	runtime.setServerUrl(DEFAULT_SERVER_URL);
	runtime.setServerToken(readServerTokenFromDisk());
	runtime.setServerTokenGetter(readServerTokenFromDisk);
	void runtime.loadRemoteModels();
	sharedModelRuntime = runtime;
	logSharedModelLoadIssues(runtime);
	return runtime;
}

export function refreshSharedModelRuntime(): void {
	const runtime = getOrCreateSharedModelRuntime();
	runtime.refresh();
	logSharedModelLoadIssues(runtime);
}

function logSharedModelLoadIssues(runtime: CodingAgentModelRuntime): void {
	const issues = runtime.getLoadIssues();
	if (issues.length === 0) return;
	for (const issue of issues) {
		if (issue.scope === "file") {
			modelsLog.warn("本地 models.json 加载失败", { filePath: issue.filePath, message: issue.message });
		} else {
			modelsLog.warn("本地模型服务商配置无效，已跳过", {
				provider: issue.provider,
				filePath: issue.filePath,
				message: issue.message,
			});
		}
	}
}

export function syncSharedModelRuntimeCredentials(
	credentials: ModelCredentialStore,
	providers: Record<string, { credentialRef?: string }>,
): void {
	const auth = sharedModelAuth;
	if (!auth) return;
	const nextProviderIds = new Set<string>();
	for (const [providerId, provider] of Object.entries(providers)) {
		if (!provider.credentialRef) continue;
		const apiKey = credentials.get(provider.credentialRef);
		if (!apiKey) continue;
		auth.setRuntimeApiKey(providerId, apiKey);
		nextProviderIds.add(providerId);
	}
	for (const providerId of syncedCredentialProviderIds) {
		if (!nextProviderIds.has(providerId)) auth.removeRuntimeApiKey(providerId);
	}
	syncedCredentialProviderIds = nextProviderIds;
}

export function readDesktopMcpDebug(cwd: string, agentDir: string): boolean {
	return SettingsRuntime.fromStorage(
		new NodeScopedTextStorage({
			global: join(agentDir, "settings.json"),
			project: resolveProjectSettingsPath(cwd, agentDir),
		}),
	).getMcpDebug();
}

function readServerTokenFromDisk(): string | undefined {
	const path = join(getAgentDir(), "settings.json");
	if (!existsSync(path)) return undefined;
	try {
		const settings = JSON.parse(readFileSync(path, "utf8")) as { serverToken?: string };
		return settings.serverToken;
	} catch {
		return undefined;
	}
}
