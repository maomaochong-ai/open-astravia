import { bindCapability, type CapabilityRegistry } from "@astravia/capability-runtime";
import {
	CAPABILITY_ERROR_CODES,
	CapabilityError,
	type Disposable,
	DOMAIN_AGENT_SETTINGS_CAPABILITIES,
	DOMAIN_BATCH_TASK_CAPABILITIES,
	DOMAIN_DOWNLOAD_CAPABILITIES,
	DOMAIN_GENERAL_SETTINGS_CAPABILITIES,
	DOMAIN_IM_CAPABILITIES,
	DOMAIN_KNOWLEDGE_CAPABILITIES,
	DOMAIN_OCR_CAPABILITIES,
	DOMAIN_PROJECT_CAPABILITIES,
	DOMAIN_QUICK_PANEL_CAPABILITIES,
	DOMAIN_SCHEDULER_CAPABILITIES,
	DOMAIN_SESSION_CAPABILITIES,
	DOMAIN_SHORTCUT_CAPABILITIES,
	DOMAIN_SKILL_CAPABILITIES,
	DOMAIN_STORAGE_USAGE_CAPABILITIES,
	DOMAIN_UPDATER_CAPABILITIES,
	DOMAIN_WEBHOOK_CAPABILITIES,
} from "@astravia-org/capability-sdk";
import type { ScheduledTask } from "../../shared/automation.js";
import type { StorageScan } from "../../shared/storage.js";
import { getDesktopAgentSettingsService } from "../agent-settings/agent-settings-service.js";
import type { ArtifactStore } from "../artifacts/artifact-store.js";
import { getDesktopBatchTaskService } from "../batch-tasks/batch-task-service.js";
import { listRuntimeSessionProjects, listSessionHistory } from "../conversations/session-query-service.js";
import { getDesktopDownloadService } from "../downloads/download-service.js";
import { getDesktopGeneralSettingsService } from "../general-settings/general-settings-service.js";
import { getImHost } from "../im-host/index.js";
import type { ImBridgeStatus } from "../im-host/status-store.js";
import type { JobManager } from "../jobs/job-manager.js";
import { getKnowledgeService } from "../knowledge/knowledge-service.js";
import { getPluginBlobFile } from "../plugins/plugin-storage-service.js";
import { getDesktopProjectService } from "../projects/project-service-instance.js";
import { getDesktopSchedulerService } from "../scheduler/scheduler-service.js";
import { getDesktopShortcutService } from "../shortcuts/shortcut-service.js";
import { getDesktopSkillService } from "../skills/skill-service.js";
import { createSwarmSkill, deleteSwarmSkill, readSwarmSkill, updateSwarmSkill } from "../skills/swarm-skill-service.js";
import { getDesktopStorageService } from "../storage/host.js";
import { getAppVersion, updaterService } from "../updater.js";
import { getWebhookManager } from "../webhook/index.js";
import { registerDesktopAiProviders } from "./ai-providers.js";
import { registerDesktopMcpProviders } from "./mcp-providers.js";
import { registerDesktopMediaProviders } from "./media-providers.js";
import { registerDesktopModelProviders } from "./model-providers.js";
import { getDesktopOcrService, registerDesktopOcrProviders } from "./ocr-providers.js";

const DOMAIN_BATCH_TASK_PROVIDER_OWNER = "astravia.domain.batch-task";
const DOMAIN_AGENT_SETTINGS_PROVIDER_OWNER = "astravia.domain.agent-settings";
const DOMAIN_GENERAL_SETTINGS_PROVIDER_OWNER = "astravia.domain.general-settings";
const DOMAIN_IM_PROVIDER_OWNER = "astravia.domain.im";
const DOMAIN_PROJECT_PROVIDER_OWNER = "astravia.domain.project";
const DOMAIN_SESSION_PROVIDER_OWNER = "astravia.domain.session";
const DOMAIN_SKILL_PROVIDER_OWNER = "astravia.domain.skill";
const DOMAIN_SHORTCUT_PROVIDER_OWNER = "astravia.domain.shortcut";
const DOMAIN_QUICK_PANEL_PROVIDER_OWNER = "astravia.domain.quick-panel";
const DOMAIN_DOWNLOAD_PROVIDER_OWNER = "astravia.domain.download";
const DOMAIN_UPDATER_PROVIDER_OWNER = "astravia.domain.updater";
const DOMAIN_KNOWLEDGE_PROVIDER_OWNER = "astravia.domain.knowledge";
const DOMAIN_SCHEDULER_PROVIDER_OWNER = "astravia.domain.scheduler";
const DOMAIN_WEBHOOK_PROVIDER_OWNER = "astravia.domain.webhook";
const DOMAIN_OCR_PROVIDER_OWNER = "astravia.domain.ocr";
const DOMAIN_STORAGE_USAGE_PROVIDER_OWNER = "astravia.domain.storage-usage";

function assertNotAborted(signal: AbortSignal): void {
	if (signal.aborted) {
		throw new CapabilityError(CAPABILITY_ERROR_CODES.ABORTED, "Capability invocation was aborted");
	}
}

/** 目录树只给设置页用，不放进插件和模型能拿到的结果。 */
function withoutExplorer({ explorer: _explorer, ...scan }: StorageScan): Omit<StorageScan, "explorer"> {
	return scan;
}

/** 定时任务的能力接口不含 Claw 发送与智能体设置，只在桌面自动化页配置。 */
function schedulerTaskForCapability({
	notifyClaw: _notifyClaw,
	agentProfileId: _agentProfileId,
	...task
}: ScheduledTask) {
	return task;
}

/** IM 能力接口的运行状态不含自动化接收对话，只在 Claw 设置页展示。 */
function imStatusForCapability({ automationDeliveryChat: _automationDeliveryChat, ...status }: ImBridgeStatus) {
	return status;
}

export function registerDesktopDomainProviders(
	registry: CapabilityRegistry,
	artifacts: ArtifactStore,
	jobs: JobManager,
): Disposable {
	const agentSettings = getDesktopAgentSettingsService();
	const batchTasks = getDesktopBatchTaskService();
	const downloads = getDesktopDownloadService();
	const generalSettings = getDesktopGeneralSettingsService();
	const im = getImHost();
	const knowledge = getKnowledgeService();
	const scheduler = getDesktopSchedulerService();
	const shortcuts = getDesktopShortcutService();
	const skills = getDesktopSkillService();
	const webhooks = getWebhookManager();
	const aiRegistration = registerDesktopAiProviders(registry);
	const mcpRegistration = registerDesktopMcpProviders(registry);
	const mediaRegistration = registerDesktopMediaProviders(registry, artifacts, jobs);
	const ocrProvidersRegistration = registerDesktopOcrProviders();
	const ocr = getDesktopOcrService();
	const ocrRegistration = registry.registerOwner(DOMAIN_OCR_PROVIDER_OWNER, [
		bindCapability(DOMAIN_OCR_CAPABILITIES.LIST_PROVIDERS, { execute: async () => ocr.listProviders() }),
		bindCapability(DOMAIN_OCR_CAPABILITIES.RECOGNIZE, {
			execute: async (input, context) => {
				return ocr.recognize(input, {
					signal: context.signal,
					inputResolver: {
						getInputPath: async (item) => {
							if (item.source.type === "workspace-file") return item.source.path;
							if (item.source.namespace !== input.ownerId) {
								throw new Error("OCR blob namespace mismatch");
							}
							const file = await getPluginBlobFile(item.source.namespace, item.source.id);
							if (!file) throw new Error("OCR blob unavailable");
							return file.path;
						},
					},
				});
			},
		}),
	]);
	const modelRegistration = registerDesktopModelProviders(registry);
	const projects = getDesktopProjectService();
	const projectRegistration = registry.registerOwner(DOMAIN_PROJECT_PROVIDER_OWNER, [
		bindCapability(DOMAIN_PROJECT_CAPABILITIES.LIST, {
			execute: async (_input, context) => {
				assertNotAborted(context.signal);
				return projects.list();
			},
		}),
		bindCapability(DOMAIN_PROJECT_CAPABILITIES.CREATE, {
			execute: async ({ name, path }, context) => {
				assertNotAborted(context.signal);
				return projects.create(name, path);
			},
		}),
		bindCapability(DOMAIN_PROJECT_CAPABILITIES.OPEN, {
			execute: async ({ path, name }, context) => {
				assertNotAborted(context.signal);
				return projects.open(path, name);
			},
		}),
		bindCapability(DOMAIN_PROJECT_CAPABILITIES.RENAME, {
			execute: async ({ path, name }, context) => {
				assertNotAborted(context.signal);
				return projects.rename(path, name);
			},
		}),
		bindCapability(DOMAIN_PROJECT_CAPABILITIES.ARCHIVE, {
			execute: async ({ path }, context) => {
				assertNotAborted(context.signal);
				await projects.archive(path);
			},
		}),
		bindCapability(DOMAIN_PROJECT_CAPABILITIES.UNARCHIVE, {
			execute: async ({ path }, context) => {
				assertNotAborted(context.signal);
				await projects.unarchive(path);
			},
		}),
		bindCapability(DOMAIN_PROJECT_CAPABILITIES.REMOVE, {
			execute: async ({ path }, context) => {
				assertNotAborted(context.signal);
				await projects.remove(path);
			},
		}),
	]);
	const agentSettingsRegistration = registry.registerOwner(DOMAIN_AGENT_SETTINGS_PROVIDER_OWNER, [
		bindCapability(DOMAIN_AGENT_SETTINGS_CAPABILITIES.GET_EXPERIMENTAL, {
			execute: async (_input, context) => {
				assertNotAborted(context.signal);
				return agentSettings.getExperimental();
			},
		}),
		bindCapability(DOMAIN_AGENT_SETTINGS_CAPABILITIES.SET_EXPERIMENTAL, {
			execute: async (input, context) => {
				assertNotAborted(context.signal);
				return agentSettings.setExperimental(input);
			},
		}),
		bindCapability(DOMAIN_AGENT_SETTINGS_CAPABILITIES.GET_IMAGE_GENERATION, {
			execute: async (_input, context) => {
				assertNotAborted(context.signal);
				return agentSettings.getImageGeneration();
			},
		}),
		bindCapability(DOMAIN_AGENT_SETTINGS_CAPABILITIES.SET_IMAGE_GENERATION, {
			execute: async (input, context) => {
				assertNotAborted(context.signal);
				return agentSettings.setImageGeneration(input);
			},
		}),
		bindCapability(DOMAIN_AGENT_SETTINGS_CAPABILITIES.GET_VIDEO_GENERATION, {
			execute: async (_input, context) => {
				assertNotAborted(context.signal);
				return agentSettings.getVideoGeneration();
			},
		}),
		bindCapability(DOMAIN_AGENT_SETTINGS_CAPABILITIES.SET_VIDEO_GENERATION, {
			execute: async (input, context) => {
				assertNotAborted(context.signal);
				return agentSettings.setVideoGeneration(input);
			},
		}),
	]);
	const generalSettingsRegistration = registry.registerOwner(DOMAIN_GENERAL_SETTINGS_PROVIDER_OWNER, [
		bindCapability(DOMAIN_GENERAL_SETTINGS_CAPABILITIES.GET, {
			execute: async (_input, context) => {
				assertNotAborted(context.signal);
				return generalSettings.getSettings();
			},
		}),
		bindCapability(DOMAIN_GENERAL_SETTINGS_CAPABILITIES.SET_NOTIFICATIONS, {
			execute: async ({ enabled }, context) => {
				assertNotAborted(context.signal);
				return generalSettings.setNotifications(enabled);
			},
		}),
		bindCapability(DOMAIN_GENERAL_SETTINGS_CAPABILITIES.SET_DEFAULT_EXECUTION_MODE, {
			execute: async ({ mode }, context) => {
				assertNotAborted(context.signal);
				return generalSettings.setDefaultExecutionMode(mode);
			},
		}),
		bindCapability(DOMAIN_GENERAL_SETTINGS_CAPABILITIES.SET_WORKSPACE, {
			execute: async ({ path }, context) => {
				assertNotAborted(context.signal);
				return generalSettings.setWorkspace(path);
			},
		}),
	]);
	const imRegistration = registry.registerOwner(DOMAIN_IM_PROVIDER_OWNER, [
		bindCapability(DOMAIN_IM_CAPABILITIES.GET_STATUS, {
			execute: async (_input, context) => {
				assertNotAborted(context.signal);
				const config = im.getPublicConfig();
				return {
					enabled: config.enabled,
					transport: config.transport,
					agentModel: config.agentModel ?? null,
					wechatBound: config.wechat.bound,
					feishuAppId: config.feishu.appId || null,
					runtime: imStatusForCapability(im.getStatus()),
				};
			},
		}),
		bindCapability(DOMAIN_IM_CAPABILITIES.LIST_LOGS, {
			execute: async ({ limit }, context) => {
				assertNotAborted(context.signal);
				return im
					.getRecentLogs()
					.slice(-limit)
					.map(({ level, msg, time, fields }) => ({
						level,
						msg,
						time,
						...(fields === undefined ? {} : { fields: { ...fields } }),
					}));
			},
		}),
		bindCapability(DOMAIN_IM_CAPABILITIES.SET_ENABLED, {
			execute: async ({ enabled }, context) => {
				assertNotAborted(context.signal);
				const result = await im.setConfig({ enabled });
				if (!result.ok) throw new Error(result.error ?? "Failed to update IM config");
				return imStatusForCapability(im.getStatus());
			},
		}),
		bindCapability(DOMAIN_IM_CAPABILITIES.RESTART, {
			execute: async (_input, context) => {
				assertNotAborted(context.signal);
				await im.restart();
				return imStatusForCapability(im.getStatus());
			},
		}),
		bindCapability(DOMAIN_IM_CAPABILITIES.SET_AGENT_MODEL, {
			execute: async ({ agentModel }, context) => {
				assertNotAborted(context.signal);
				const config = im.getPublicConfig();
				const result = await im.setConfig({ enabled: config.enabled, agentModel });
				if (!result.ok) throw new Error(result.error ?? "Failed to set IM agent model");
				return imStatusForCapability(im.getStatus());
			},
		}),
	]);
	const batchTaskRegistration = registry.registerOwner(DOMAIN_BATCH_TASK_PROVIDER_OWNER, [
		bindCapability(DOMAIN_BATCH_TASK_CAPABILITIES.LIST_PROJECTS, {
			execute: async (_input, context) => {
				assertNotAborted(context.signal);
				return batchTasks.listProjects();
			},
		}),
		bindCapability(DOMAIN_BATCH_TASK_CAPABILITIES.GET_PROJECT, {
			execute: async ({ projectId }, context) => {
				assertNotAborted(context.signal);
				return batchTasks.getProject(projectId);
			},
		}),
		bindCapability(DOMAIN_BATCH_TASK_CAPABILITIES.CREATE_PROJECT, {
			execute: async ({ data }, context) => {
				assertNotAborted(context.signal);
				return batchTasks.createProject({ ...data });
			},
		}),
		bindCapability(DOMAIN_BATCH_TASK_CAPABILITIES.UPDATE_PROJECT, {
			execute: async ({ projectId, data }, context) => {
				assertNotAborted(context.signal);
				return batchTasks.updateProject(projectId, { ...data });
			},
		}),
		bindCapability(DOMAIN_BATCH_TASK_CAPABILITIES.DELETE_PROJECT, {
			execute: async ({ projectId }, context) => {
				assertNotAborted(context.signal);
				return batchTasks.deleteProject(projectId);
			},
		}),
		bindCapability(DOMAIN_BATCH_TASK_CAPABILITIES.RUN_TASK, {
			execute: async ({ projectId, taskId }, context) => {
				assertNotAborted(context.signal);
				return batchTasks.runTask(projectId, taskId);
			},
		}),
		bindCapability(DOMAIN_BATCH_TASK_CAPABILITIES.RETRY_TASK, {
			execute: async ({ projectId, taskId }, context) => {
				assertNotAborted(context.signal);
				return batchTasks.retryTask(projectId, taskId);
			},
		}),
		bindCapability(DOMAIN_BATCH_TASK_CAPABILITIES.STOP_TASK, {
			execute: async ({ projectId, taskId }, context) => {
				assertNotAborted(context.signal);
				return batchTasks.stopTask(projectId, taskId);
			},
		}),
		bindCapability(DOMAIN_BATCH_TASK_CAPABILITIES.DELETE_TASK, {
			execute: async ({ projectId, taskId }, context) => {
				assertNotAborted(context.signal);
				return batchTasks.deleteTask(projectId, taskId);
			},
		}),
		bindCapability(DOMAIN_BATCH_TASK_CAPABILITIES.RESUME_TASK, {
			execute: async ({ projectId, taskId }, context) => {
				assertNotAborted(context.signal);
				return batchTasks.resumeTask(projectId, taskId);
			},
		}),
		bindCapability(DOMAIN_BATCH_TASK_CAPABILITIES.RESUME_TASK_WITH_TEXT, {
			execute: async ({ projectId, taskId, text }, context) => {
				assertNotAborted(context.signal);
				return batchTasks.resumeTask(projectId, taskId, text);
			},
		}),
		bindCapability(DOMAIN_BATCH_TASK_CAPABILITIES.DELETE_TASK_SESSION, {
			execute: async ({ projectId, taskId }, context) => {
				assertNotAborted(context.signal);
				return batchTasks.deleteTaskSession(projectId, taskId);
			},
		}),
		bindCapability(DOMAIN_BATCH_TASK_CAPABILITIES.DELETE_ALL_TASKS, {
			execute: async ({ projectId }, context) => {
				assertNotAborted(context.signal);
				return batchTasks.deleteAllTasks(projectId);
			},
		}),
		bindCapability(DOMAIN_BATCH_TASK_CAPABILITIES.START_PROJECT, {
			execute: async ({ projectId }, context) => {
				assertNotAborted(context.signal);
				return batchTasks.startProject(projectId);
			},
		}),
		bindCapability(DOMAIN_BATCH_TASK_CAPABILITIES.STOP_PROJECT, {
			execute: async ({ projectId }, context) => {
				assertNotAborted(context.signal);
				return batchTasks.stopProject(projectId);
			},
		}),
		bindCapability(DOMAIN_BATCH_TASK_CAPABILITIES.RESET_PROJECT, {
			execute: async ({ projectId }, context) => {
				assertNotAborted(context.signal);
				return batchTasks.resetProject(projectId);
			},
		}),
		bindCapability(DOMAIN_BATCH_TASK_CAPABILITIES.RESET_FAILED_TASKS, {
			execute: async ({ projectId, taskIds }, context) => {
				assertNotAborted(context.signal);
				return batchTasks.resetFailedTasks(projectId, taskIds);
			},
		}),
	]);
	const sessionRegistration = registry.registerOwner(DOMAIN_SESSION_PROVIDER_OWNER, [
		bindCapability(DOMAIN_SESSION_CAPABILITIES.LIST, {
			execute: async ({ cwd }, context) => {
				assertNotAborted(context.signal);
				return listSessionHistory(cwd);
			},
		}),
		bindCapability(DOMAIN_SESSION_CAPABILITIES.LIST_RUNTIME_PROJECTS, {
			execute: async (_input, context) => {
				assertNotAborted(context.signal);
				return listRuntimeSessionProjects();
			},
		}),
	]);
	const skillRegistration = registry.registerOwner(DOMAIN_SKILL_PROVIDER_OWNER, [
		bindCapability(DOMAIN_SKILL_CAPABILITIES.LIST, {
			execute: async ({ cwd }, context) => {
				assertNotAborted(context.signal);
				return skills.list(cwd);
			},
		}),
		bindCapability(DOMAIN_SKILL_CAPABILITIES.LIST_INSTALLED, {
			execute: async (_input, context) => {
				assertNotAborted(context.signal);
				return skills.getManifest();
			},
		}),
		bindCapability(DOMAIN_SKILL_CAPABILITIES.SET_ENABLED, {
			execute: async ({ name, enabled }, context) => {
				assertNotAborted(context.signal);
				return skills.setEnabled(name, enabled);
			},
		}),
		bindCapability(DOMAIN_SKILL_CAPABILITIES.UNINSTALL, {
			execute: async ({ name }, context) => {
				assertNotAborted(context.signal);
				await skills.uninstall(name);
			},
		}),
		bindCapability(DOMAIN_SKILL_CAPABILITIES.SWARM_READ, {
			execute: async ({ name }, context) => {
				assertNotAborted(context.signal);
				return readSwarmSkill(name);
			},
		}),
		bindCapability(DOMAIN_SKILL_CAPABILITIES.SWARM_CREATE, {
			execute: async (input, context) => {
				assertNotAborted(context.signal);
				return createSwarmSkill(input);
			},
		}),
		bindCapability(DOMAIN_SKILL_CAPABILITIES.SWARM_UPDATE, {
			execute: async ({ name, ...patch }, context) => {
				assertNotAborted(context.signal);
				return updateSwarmSkill(name, patch);
			},
		}),
		bindCapability(DOMAIN_SKILL_CAPABILITIES.SWARM_DELETE, {
			execute: async ({ name }, context) => {
				assertNotAborted(context.signal);
				return deleteSwarmSkill(name);
			},
		}),
	]);
	const shortcutRegistration = registry.registerOwner(DOMAIN_SHORTCUT_PROVIDER_OWNER, [
		bindCapability(DOMAIN_SHORTCUT_CAPABILITIES.GET_SETTINGS, {
			execute: async (_input, context) => {
				assertNotAborted(context.signal);
				return shortcuts.getSettings();
			},
		}),
		bindCapability(DOMAIN_SHORTCUT_CAPABILITIES.SET_BINDING, {
			execute: async ({ id, shortcut }, context) => {
				assertNotAborted(context.signal);
				return shortcuts.setBinding(id, shortcut);
			},
		}),
		bindCapability(DOMAIN_SHORTCUT_CAPABILITIES.RESET_BINDING, {
			execute: async ({ id }, context) => {
				assertNotAborted(context.signal);
				return shortcuts.resetBinding(id);
			},
		}),
		bindCapability(DOMAIN_SHORTCUT_CAPABILITIES.RESET_ALL_BINDINGS, {
			execute: async (_input, context) => {
				assertNotAborted(context.signal);
				return shortcuts.resetAllBindings();
			},
		}),
	]);
	const quickPanelRegistration = registry.registerOwner(DOMAIN_QUICK_PANEL_PROVIDER_OWNER, [
		bindCapability(DOMAIN_QUICK_PANEL_CAPABILITIES.SET_TRIGGER, {
			execute: async ({ trigger }, context) => {
				assertNotAborted(context.signal);
				return shortcuts.setQuickPanelTrigger(trigger);
			},
		}),
		bindCapability(DOMAIN_QUICK_PANEL_CAPABILITIES.SET_POST_SEND_BEHAVIOR, {
			execute: async ({ behavior }, context) => {
				assertNotAborted(context.signal);
				return shortcuts.setQuickPanelPostSendBehavior(behavior);
			},
		}),
	]);
	const downloadRegistration = registry.registerOwner(DOMAIN_DOWNLOAD_PROVIDER_OWNER, [
		bindCapability(DOMAIN_DOWNLOAD_CAPABILITIES.LIST, {
			execute: async (_input, context) => {
				assertNotAborted(context.signal);
				return downloads.list();
			},
		}),
		bindCapability(DOMAIN_DOWNLOAD_CAPABILITIES.CANCEL, {
			execute: async ({ id }, context) => {
				assertNotAborted(context.signal);
				downloads.cancel(id);
			},
		}),
	]);
	const storageUsageRegistration = registry.registerOwner(DOMAIN_STORAGE_USAGE_PROVIDER_OWNER, [
		bindCapability(DOMAIN_STORAGE_USAGE_CAPABILITIES.SCAN, {
			execute: async (_input, context) => {
				assertNotAborted(context.signal);
				return withoutExplorer(await getDesktopStorageService().scan());
			},
		}),
		bindCapability(DOMAIN_STORAGE_USAGE_CAPABILITIES.GET_LAST_SCAN, {
			execute: async (_input, context) => {
				assertNotAborted(context.signal);
				const scan = getDesktopStorageService().getLastScan();
				return scan && withoutExplorer(scan);
			},
		}),
		bindCapability(DOMAIN_STORAGE_USAGE_CAPABILITIES.CLEAN, {
			execute: async ({ ids }, context) => {
				assertNotAborted(context.signal);
				return getDesktopStorageService().clean(ids, "agent");
			},
		}),
	]);
	const updaterRegistration = registry.registerOwner(DOMAIN_UPDATER_PROVIDER_OWNER, [
		bindCapability(DOMAIN_UPDATER_CAPABILITIES.GET_STATE, {
			execute: async (_input, context) => {
				assertNotAborted(context.signal);
				return updaterService.getState();
			},
		}),
		bindCapability(DOMAIN_UPDATER_CAPABILITIES.GET_CURRENT_VERSION, {
			execute: async (_input, context) => {
				assertNotAborted(context.signal);
				return getAppVersion();
			},
		}),
		bindCapability(DOMAIN_UPDATER_CAPABILITIES.CHECK, {
			execute: async (_input, context) => {
				assertNotAborted(context.signal);
				return updaterService.check();
			},
		}),
		bindCapability(DOMAIN_UPDATER_CAPABILITIES.DOWNLOAD, {
			execute: async (_input, context) => {
				assertNotAborted(context.signal);
				return updaterService.startDownload();
			},
		}),
		bindCapability(DOMAIN_UPDATER_CAPABILITIES.INSTALL, {
			execute: async (_input, context) => {
				assertNotAborted(context.signal);
				await updaterService.install();
			},
		}),
		bindCapability(DOMAIN_UPDATER_CAPABILITIES.DISMISS, {
			execute: async (_input, context) => {
				assertNotAborted(context.signal);
				updaterService.dismissReady();
			},
		}),
		bindCapability(DOMAIN_UPDATER_CAPABILITIES.CANCEL, {
			execute: async (_input, context) => {
				assertNotAborted(context.signal);
				updaterService.cancel();
			},
		}),
	]);
	const knowledgeRegistration = registry.registerOwner(DOMAIN_KNOWLEDGE_PROVIDER_OWNER, [
		bindCapability(DOMAIN_KNOWLEDGE_CAPABILITIES.LIST_BASES, {
			execute: async (_input, context) => {
				assertNotAborted(context.signal);
				return knowledge.listBases();
			},
		}),
		bindCapability(DOMAIN_KNOWLEDGE_CAPABILITIES.LIST_FILE_STATUSES, {
			execute: async (_input, context) => {
				assertNotAborted(context.signal);
				return knowledge.listFileStatuses();
			},
		}),
		bindCapability(DOMAIN_KNOWLEDGE_CAPABILITIES.GET_PROCESSING_STATUS, {
			execute: async (_input, context) => {
				assertNotAborted(context.signal);
				return knowledge.isProcessing();
			},
		}),
		bindCapability(DOMAIN_KNOWLEDGE_CAPABILITIES.GET_PROCESSING_SETTINGS, {
			execute: async (_input, context) => {
				assertNotAborted(context.signal);
				return knowledge.getProcessing();
			},
		}),
		bindCapability(DOMAIN_KNOWLEDGE_CAPABILITIES.CREATE_BASE, {
			execute: async ({ name }, context) => {
				assertNotAborted(context.signal);
				await knowledge.createBase(name);
			},
		}),
		bindCapability(DOMAIN_KNOWLEDGE_CAPABILITIES.RENAME_BASE, {
			execute: async ({ name, newName }, context) => {
				assertNotAborted(context.signal);
				await knowledge.renameBase(name, newName);
			},
		}),
		bindCapability(DOMAIN_KNOWLEDGE_CAPABILITIES.DELETE_BASE, {
			execute: async ({ name }, context) => {
				assertNotAborted(context.signal);
				await knowledge.deleteBase(name);
			},
		}),
		bindCapability(DOMAIN_KNOWLEDGE_CAPABILITIES.ADD_FILES, {
			execute: async ({ kbId, paths, move }, context) => {
				assertNotAborted(context.signal);
				await knowledge.addFiles(kbId, paths, move);
			},
		}),
		bindCapability(DOMAIN_KNOWLEDGE_CAPABILITIES.DELETE_ENTRY, {
			execute: async ({ kbId, relPath }, context) => {
				assertNotAborted(context.signal);
				await knowledge.deleteEntry(kbId, relPath);
			},
		}),
		bindCapability(DOMAIN_KNOWLEDGE_CAPABILITIES.SCAN_NOW, {
			execute: async (_input, context) => {
				assertNotAborted(context.signal);
				return knowledge.scanNow();
			},
		}),
		bindCapability(DOMAIN_KNOWLEDGE_CAPABILITIES.RETRY_FAILED, {
			execute: async (_input, context) => {
				assertNotAborted(context.signal);
				return knowledge.retryFailed();
			},
		}),
		bindCapability(DOMAIN_KNOWLEDGE_CAPABILITIES.SET_PROCESSING_SETTINGS, {
			execute: async ({ data }, context) => {
				assertNotAborted(context.signal);
				return knowledge.setProcessing(data);
			},
		}),
	]);
	const schedulerRegistration = registry.registerOwner(DOMAIN_SCHEDULER_PROVIDER_OWNER, [
		bindCapability(DOMAIN_SCHEDULER_CAPABILITIES.LIST_TASKS, {
			execute: async (_input, context) => {
				assertNotAborted(context.signal);
				return (await scheduler.listTasks()).map(schedulerTaskForCapability);
			},
		}),
		bindCapability(DOMAIN_SCHEDULER_CAPABILITIES.GET_TASK, {
			execute: async ({ taskId }, context) => {
				assertNotAborted(context.signal);
				return schedulerTaskForCapability(await scheduler.getTask(taskId));
			},
		}),
		bindCapability(DOMAIN_SCHEDULER_CAPABILITIES.LIST_HISTORY, {
			execute: async ({ taskId }, context) => {
				assertNotAborted(context.signal);
				return scheduler.getHistory(taskId);
			},
		}),
		bindCapability(DOMAIN_SCHEDULER_CAPABILITIES.CREATE_TASK, {
			execute: async ({ data }, context) => {
				assertNotAborted(context.signal);
				return schedulerTaskForCapability(await scheduler.createTask({ ...data }));
			},
		}),
		bindCapability(DOMAIN_SCHEDULER_CAPABILITIES.UPDATE_TASK, {
			execute: async ({ taskId, data }, context) => {
				assertNotAborted(context.signal);
				return schedulerTaskForCapability(await scheduler.updateTask(taskId, { ...data }));
			},
		}),
		bindCapability(DOMAIN_SCHEDULER_CAPABILITIES.DELETE_TASK, {
			execute: async ({ taskId }, context) => {
				assertNotAborted(context.signal);
				return scheduler.deleteTask(taskId);
			},
		}),
		bindCapability(DOMAIN_SCHEDULER_CAPABILITIES.SET_ENABLED, {
			execute: async ({ taskId, enabled }, context) => {
				assertNotAborted(context.signal);
				return schedulerTaskForCapability(await scheduler.setEnabled(taskId, enabled));
			},
		}),
		bindCapability(DOMAIN_SCHEDULER_CAPABILITIES.RUN_TASK, {
			execute: async ({ taskId }, context) => {
				assertNotAborted(context.signal);
				return scheduler.runNow(taskId);
			},
		}),
		bindCapability(DOMAIN_SCHEDULER_CAPABILITIES.ABORT_TASK, {
			execute: async ({ taskId }, context) => {
				assertNotAborted(context.signal);
				return scheduler.abort(taskId);
			},
		}),
	]);
	const webhookRegistration = registry.registerOwner(DOMAIN_WEBHOOK_PROVIDER_OWNER, [
		bindCapability(DOMAIN_WEBHOOK_CAPABILITIES.LIST_ENDPOINTS, {
			execute: async (_input, context) => {
				assertNotAborted(context.signal);
				return webhooks.list();
			},
		}),
		bindCapability(DOMAIN_WEBHOOK_CAPABILITIES.LIST_PROVIDERS, {
			execute: async (_input, context) => {
				assertNotAborted(context.signal);
				return webhooks.listProviderDescriptors();
			},
		}),
		bindCapability(DOMAIN_WEBHOOK_CAPABILITIES.CREATE_ENDPOINT, {
			execute: async ({ data }, context) => {
				assertNotAborted(context.signal);
				return webhooks.create({ ...data });
			},
		}),
		bindCapability(DOMAIN_WEBHOOK_CAPABILITIES.UPDATE_ENDPOINT, {
			execute: async ({ id, data }, context) => {
				assertNotAborted(context.signal);
				return webhooks.update(id, { ...data });
			},
		}),
		bindCapability(DOMAIN_WEBHOOK_CAPABILITIES.DELETE_ENDPOINT, {
			execute: async ({ id }, context) => {
				assertNotAborted(context.signal);
				webhooks.delete(id);
			},
		}),
		bindCapability(DOMAIN_WEBHOOK_CAPABILITIES.SET_ENABLED, {
			execute: async ({ id, enabled }, context) => {
				assertNotAborted(context.signal);
				return webhooks.setEnabled(id, enabled);
			},
		}),
		bindCapability(DOMAIN_WEBHOOK_CAPABILITIES.TEST_ENDPOINT, {
			execute: async ({ id }, context) => {
				assertNotAborted(context.signal);
				return webhooks.test(id);
			},
		}),
		bindCapability(DOMAIN_WEBHOOK_CAPABILITIES.SEND_MESSAGE, {
			execute: async ({ id, message }, context) => {
				assertNotAborted(context.signal);
				return webhooks.send(id, { ...message });
			},
		}),
	]);
	return {
		dispose: () => {
			aiRegistration.dispose();
			mcpRegistration.dispose();
			mediaRegistration.dispose();
			ocrRegistration.dispose();
			ocrProvidersRegistration.dispose();
			modelRegistration.dispose();
			webhookRegistration.dispose();
			schedulerRegistration.dispose();
			knowledgeRegistration.dispose();
			updaterRegistration.dispose();
			storageUsageRegistration.dispose();
			downloadRegistration.dispose();
			batchTaskRegistration.dispose();
			quickPanelRegistration.dispose();
			shortcutRegistration.dispose();
			skillRegistration.dispose();
			sessionRegistration.dispose();
			projectRegistration.dispose();
			imRegistration.dispose();
			generalSettingsRegistration.dispose();
			agentSettingsRegistration.dispose();
		},
	};
}
