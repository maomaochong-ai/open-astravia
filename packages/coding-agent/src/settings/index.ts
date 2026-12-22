import type { SettingsRuntime as SettingsRuntimeContract } from "./contracts/settings-runtime.js";
import { createInMemorySettingsRuntime, createSettingsRuntimeFromStorage } from "./runtime/create-settings-runtime.js";

export type { HostSettingsPort } from "./contracts/host-settings.js";
export type { ModelSettingsPort } from "./contracts/model-settings.js";
export type { ResourceSettingsPort } from "./contracts/resource-settings.js";
export type {
	ResolvedCompactionSettings,
	ResolvedRetrySettings,
	SessionSettingsPort,
} from "./contracts/session-settings.js";
export type {
	BranchSummarySettings,
	CompactionSettings,
	ImageSettings,
	MarkdownSettings,
	PackageSource,
	PersonalizationSettings,
	RetrySettings,
	SettingsDocument,
	SettingsScope,
	TerminalSettings,
	ThinkingBudgetsSettings,
	TransportSetting,
} from "./contracts/settings-document.js";
export type { SettingsError, SettingsLifecyclePort } from "./contracts/settings-lifecycle.js";
export type { SettingsStoragePort } from "./contracts/settings-storage.js";
export { MemorySettingsStorage } from "./storage/memory-settings-storage.js";
export type { HostSettingsDefaults } from "./views/host-settings.js";

export type SettingsRuntime = SettingsRuntimeContract;

export {
	CODING_AGENT_COMPACTION_CONFIGURATION,
	CODING_AGENT_COMPACTION_CONFIGURATION_ID,
	type CodingAgentCompactionConfiguration,
} from "./configuration/compaction-configuration.js";

export {
	CODEMODE_LEVELS,
	CODING_AGENT_EXPERIMENTAL_CONFIGURATION,
	CODING_AGENT_EXPERIMENTAL_CONFIGURATION_ID,
	type CodemodeLevel,
	type CodingAgentExperimentalConfiguration,
} from "./configuration/experimental-configuration.js";
export {
	CODING_AGENT_RETRY_CONFIGURATION,
	CODING_AGENT_RETRY_CONFIGURATION_ID,
	type CodingAgentRetryConfiguration,
	DEFAULT_CODING_AGENT_MAX_RETRIES,
} from "./configuration/retry-configuration.js";

export const SettingsRuntime = {
	fromStorage: createSettingsRuntimeFromStorage,
	inMemory: createInMemorySettingsRuntime,
} as const;

export { createInMemorySettingsRuntime, createSettingsRuntimeFromStorage };
