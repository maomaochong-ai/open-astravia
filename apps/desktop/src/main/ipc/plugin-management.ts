import { join } from "node:path";
import { app, BrowserWindow, dialog, ipcMain, type SaveDialogOptions } from "electron";
import { PLUGIN_SYSTEM_CHANNELS } from "../../shared/plugin-capability-ipc.js";
import { PLUGIN_MANAGEMENT_CHANNELS } from "../../shared/plugin-ipc.js";
import { getDesktopCapabilityHost } from "../capabilities/capability-host.js";
import { mainT } from "../i18n/index.js";
import type { PluginActionService } from "../plugins/plugin-action-service.js";
import { PLUGIN_API_VERSION } from "../plugins/plugin-api-version.js";
import {
	getInstalledPluginPackage,
	listPlugins,
	pluginAgentContributionService,
	previewPluginPackage,
} from "../plugins/plugin-catalog.js";
import { startPluginDevWatch } from "../plugins/plugin-dev-watch.js";
import { createPluginLifecycleService } from "../plugins/plugin-lifecycle-production.js";
import { writePluginPackage } from "../plugins/plugin-package-export.js";
import { ASTRAVIA_PLUGIN_PACKAGE_EXTENSION } from "../plugins/plugin-package-extension.js";
import { pluginPackageOpenQueue } from "../plugins/plugin-package-open-queue.js";
import { refreshAgentPlugins } from "../plugins/plugin-runtime-service.js";
import {
	asArchiveBuffer,
	asCommandNames,
	asOptions,
	asPermissions,
	asPluginId,
	asRequiredString,
} from "./plugin-input-parsers.js";

export function registerPluginManagementIpc(pluginActionService: PluginActionService): () => void {
	const capabilityAdapter = getDesktopCapabilityHost().adapters.plugin;
	const lifecycle = createPluginLifecycleService(pluginActionService, (id) => capabilityAdapter.allowFinalStorage(id));

	// Plugins are never hidden by the working mode: the renderer sees the full installed inventory.
	ipcMain.handle(PLUGIN_MANAGEMENT_CHANNELS.LIST, () => lifecycle.list());
	// The capability marketplace uses the same complete inventory.
	ipcMain.handle(PLUGIN_MANAGEMENT_CHANNELS.LIST_ALL, () => listPlugins());
	ipcMain.handle(PLUGIN_MANAGEMENT_CHANNELS.INSTALL_FROM_ARCHIVE, (_event, archiveBuffer: unknown, options: unknown) =>
		lifecycle.installArchive(asArchiveBuffer(archiveBuffer), asOptions(options)),
	);
	ipcMain.handle(PLUGIN_MANAGEMENT_CHANNELS.INSTALL_FROM_URL, (_event, url: unknown, options: unknown) =>
		lifecycle.installUrl(asRequiredString(url, "plugin URL"), asOptions(options)),
	);
	ipcMain.handle(PLUGIN_MANAGEMENT_CHANNELS.INSTALL_FROM_PATH, (_event, path: unknown, options: unknown) =>
		lifecycle.installPath(asRequiredString(path, "plugin path"), asOptions(options)),
	);
	ipcMain.handle(PLUGIN_MANAGEMENT_CHANNELS.PREVIEW_PACKAGE, (_event, path: unknown) =>
		previewPluginPackage(asRequiredString(path, "plugin path")),
	);
	ipcMain.handle(PLUGIN_MANAGEMENT_CHANNELS.TAKE_OPENED_PACKAGES, () => pluginPackageOpenQueue.take());
	ipcMain.handle(PLUGIN_MANAGEMENT_CHANNELS.EXPORT_PACKAGE, async (event, id: unknown) => {
		const pluginId = asPluginId(id);
		const { version, sourceDir } = getInstalledPluginPackage(pluginId);
		const options: SaveDialogOptions = {
			title: mainT("pluginPackage.exportTitle"),
			defaultPath: join(app.getPath("downloads"), `${pluginId}-${version}${ASTRAVIA_PLUGIN_PACKAGE_EXTENSION}`),
			filters: [
				{
					name: mainT("pluginPackage.fileType"),
					extensions: [ASTRAVIA_PLUGIN_PACKAGE_EXTENSION.slice(1)],
				},
			],
			properties: ["createDirectory", "showOverwriteConfirmation"],
		};
		const owner = BrowserWindow.fromWebContents(event.sender);
		const result = owner ? await dialog.showSaveDialog(owner, options) : await dialog.showSaveDialog(options);
		if (result.canceled || !result.filePath) return {};
		await writePluginPackage({ pluginId, sourceDir, targetPath: result.filePath });
		return { path: result.filePath };
	});
	ipcMain.handle(PLUGIN_MANAGEMENT_CHANNELS.REGISTER_MODE_GATE, (_event, id: unknown) => {
		const pluginId = asPluginId(id);
		pluginAgentContributionService.registerModeGate(pluginId);
		refreshAgentPlugins({ reason: "management:register-mode-gate", pluginId });
	});
	ipcMain.handle(PLUGIN_MANAGEMENT_CHANNELS.SET_CONTRIBUTION_MODE, (_event, id: unknown, active: unknown) => {
		const pluginId = asPluginId(id);
		pluginAgentContributionService.setContributionMode(pluginId, active === true);
		refreshAgentPlugins({ reason: "management:set-contribution-mode", pluginId });
	});
	ipcMain.handle(PLUGIN_MANAGEMENT_CHANNELS.UNINSTALL, (_event, id: unknown) => lifecycle.uninstall(asPluginId(id)));
	ipcMain.handle(PLUGIN_MANAGEMENT_CHANNELS.SET_ENABLED, (_event, id: unknown, enabled: unknown) =>
		lifecycle.setEnabled(asPluginId(id), enabled === true),
	);
	ipcMain.handle(PLUGIN_MANAGEMENT_CHANNELS.GRANT_PERMISSIONS, (_event, id: unknown, permissions: unknown) =>
		lifecycle.grantPermissions(asPluginId(id), asPermissions(permissions)),
	);
	ipcMain.handle(PLUGIN_MANAGEMENT_CHANNELS.REVOKE_PERMISSIONS, (_event, id: unknown, permissions: unknown) =>
		lifecycle.revokePermissions(asPluginId(id), asPermissions(permissions)),
	);
	ipcMain.handle(PLUGIN_MANAGEMENT_CHANNELS.GRANT_COMMANDS, (_event, id: unknown, names: unknown) =>
		lifecycle.grantCommands(asPluginId(id), asCommandNames(names)),
	);
	ipcMain.handle(PLUGIN_MANAGEMENT_CHANNELS.REVOKE_COMMANDS, (_event, id: unknown, names: unknown) =>
		lifecycle.revokeCommands(asPluginId(id), asCommandNames(names)),
	);
	ipcMain.handle(PLUGIN_MANAGEMENT_CHANNELS.APPLY_SETUP, (_event, id: unknown, input: unknown) => {
		if (!input || typeof input !== "object") throw new Error("Invalid plugin setup");
		const setup = input as Record<string, unknown>;
		return lifecycle.applySetup(asPluginId(id), {
			enabled: setup.enabled === true,
			grantedPermissions: asPermissions(setup.grantedPermissions),
			grantedCommands: asCommandNames(setup.grantedCommands),
		});
	});
	ipcMain.handle(PLUGIN_MANAGEMENT_CHANNELS.RELOAD, (_event, id: unknown) => lifecycle.reload(asPluginId(id)));

	ipcMain.handle(PLUGIN_SYSTEM_CHANNELS.LIST, (_event, sessionId: unknown) => {
		capabilityAdapter.assertOfficialSession(asPluginId(sessionId));
		return lifecycle.list();
	});
	ipcMain.handle(PLUGIN_SYSTEM_CHANNELS.HOST_API_VERSION, (_event, sessionId: unknown) => {
		capabilityAdapter.assertOfficialSession(asPluginId(sessionId));
		return PLUGIN_API_VERSION;
	});
	ipcMain.handle(
		PLUGIN_SYSTEM_CHANNELS.INSTALL_FROM_URL,
		(_event, sessionId: unknown, url: unknown, options: unknown) => {
			capabilityAdapter.assertOfficialSession(asPluginId(sessionId));
			return lifecycle.installUrl(asRequiredString(url, "plugin URL"), asOptions(options));
		},
	);
	ipcMain.handle(
		PLUGIN_SYSTEM_CHANNELS.INSTALL_FROM_PATH,
		(_event, sessionId: unknown, path: unknown, options: unknown) => {
			capabilityAdapter.assertOfficialSession(asPluginId(sessionId));
			return lifecycle.installOfficialPath(asRequiredString(path, "plugin path"), asOptions(options));
		},
	);
	ipcMain.handle(PLUGIN_SYSTEM_CHANNELS.UNINSTALL, (_event, sessionId: unknown, id: unknown) => {
		capabilityAdapter.assertOfficialSession(asPluginId(sessionId));
		return lifecycle.uninstall(asPluginId(id));
	});
	ipcMain.handle(PLUGIN_SYSTEM_CHANNELS.SET_ENABLED, (_event, sessionId: unknown, id: unknown, enabled: unknown) => {
		capabilityAdapter.assertOfficialSession(asPluginId(sessionId));
		return lifecycle.setEnabled(asPluginId(id), enabled === true);
	});
	ipcMain.handle(PLUGIN_SYSTEM_CHANNELS.RELOAD, (_event, sessionId: unknown, id: unknown) => {
		capabilityAdapter.assertOfficialSession(asPluginId(sessionId));
		return lifecycle.reload(asPluginId(id));
	});
	ipcMain.handle(
		PLUGIN_MANAGEMENT_CHANNELS.DEV_WATCH_START,
		(_event, sessionId: unknown, id: unknown, projectDir: unknown) => {
			capabilityAdapter.assertOfficialSession(asPluginId(sessionId));
			const pluginId = asPluginId(id);
			if (typeof projectDir !== "string" || projectDir.trim().length === 0) {
				throw new Error("Invalid plugin project dir");
			}
			return startPluginDevWatch(pluginId, projectDir.trim());
		},
	);
	ipcMain.handle(PLUGIN_MANAGEMENT_CHANNELS.DEV_WATCH_STOP, (_event, sessionId: unknown, id: unknown) => {
		capabilityAdapter.assertOfficialSession(asPluginId(sessionId));
		lifecycle.stopDevWatch(asPluginId(id));
	});

	return () => {
		for (const channel of Object.values(PLUGIN_MANAGEMENT_CHANNELS)) ipcMain.removeHandler(channel);
		for (const channel of Object.values(PLUGIN_SYSTEM_CHANNELS)) ipcMain.removeHandler(channel);
	};
}
