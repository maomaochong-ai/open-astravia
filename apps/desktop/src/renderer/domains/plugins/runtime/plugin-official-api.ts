import type { PluginOfficialApi } from "@astravia-org/plugin-sdk";
import type { InstalledPlugin } from "@preload/api";
import { createOfficialAgentApi } from "./plugin-official-agent";
import { createOfficialAppearanceApi } from "./plugin-official-appearance";
import { createOfficialBatchTasksApi } from "./plugin-official-batch-tasks";
import { createOfficialDialogApi } from "./plugin-official-dialog";
import { createOfficialDownloadsApi } from "./plugin-official-downloads";
import { createOfficialGeneralApi } from "./plugin-official-general";
import { createOfficialImApi } from "./plugin-official-im";
import { createOfficialKnowledgeApi } from "./plugin-official-knowledge";
import { createOfficialMcpApi } from "./plugin-official-mcp";
import { createOfficialModelsApi } from "./plugin-official-models";
import { createOfficialNavigationApi } from "./plugin-official-navigation";
import { createOfficialPluginsApi } from "./plugin-official-plugins";
import { createOfficialProjectsApi } from "./plugin-official-projects";
import { createOfficialSchedulerApi } from "./plugin-official-scheduler";
import { createOfficialSessionsApi } from "./plugin-official-sessions";
import { createOfficialShellApi } from "./plugin-official-shell";
import { createOfficialShortcutsApi } from "./plugin-official-shortcuts";
import { createOfficialSkillsApi } from "./plugin-official-skills";
import { createOfficialStorageUsageApi } from "./plugin-official-storage-usage";
import { createOfficialUpdaterApi } from "./plugin-official-updater";
import { createOfficialWebhookApi } from "./plugin-official-webhook";
import { pluginRendererCapabilityHost } from "./plugin-renderer-capability-host";

export function createPluginOfficialApi(plugin: InstalledPlugin, capabilitySessionId: string): PluginOfficialApi {
	const assertOfficial = (): void => {
		pluginRendererCapabilityHost.assertOfficialSession(capabilitySessionId);
	};

	return {
		general: createOfficialGeneralApi(assertOfficial, capabilitySessionId),
		agent: createOfficialAgentApi(assertOfficial, capabilitySessionId),
		downloads: createOfficialDownloadsApi(assertOfficial, capabilitySessionId),
		dialog: createOfficialDialogApi(assertOfficial),
		shell: createOfficialShellApi(assertOfficial),
		updater: createOfficialUpdaterApi(assertOfficial, capabilitySessionId),
		storageUsage: createOfficialStorageUsageApi(assertOfficial, capabilitySessionId),
		webhook: createOfficialWebhookApi(assertOfficial, capabilitySessionId),
		skills: createOfficialSkillsApi(assertOfficial, capabilitySessionId),
		shortcuts: createOfficialShortcutsApi(assertOfficial, capabilitySessionId),
		im: createOfficialImApi(assertOfficial, capabilitySessionId),
		mcp: createOfficialMcpApi(assertOfficial, capabilitySessionId),
		models: createOfficialModelsApi(assertOfficial, capabilitySessionId),
		projects: createOfficialProjectsApi(assertOfficial, capabilitySessionId),
		plugins: createOfficialPluginsApi(assertOfficial, capabilitySessionId),
		knowledge: createOfficialKnowledgeApi(assertOfficial, capabilitySessionId),
		batchTasks: createOfficialBatchTasksApi(assertOfficial, capabilitySessionId),
		scheduler: createOfficialSchedulerApi(assertOfficial, capabilitySessionId),
		appearance: createOfficialAppearanceApi(capabilitySessionId),
		sessions: createOfficialSessionsApi(plugin, capabilitySessionId),
		navigation: createOfficialNavigationApi(capabilitySessionId),
	};
}
