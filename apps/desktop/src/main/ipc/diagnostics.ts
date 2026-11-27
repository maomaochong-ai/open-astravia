import { copyFile, rm } from "node:fs/promises";
import { extname, join } from "node:path";
import { app, BrowserWindow, dialog, ipcMain, type SaveDialogOptions } from "electron";
import { buildDiagnosticsBundle, diagnosticsBundleFileName } from "../diagnostics-bundle.js";
import { getAppLogBaseDir, writeAppLog } from "../logger.js";

const DIAGNOSTICS_CHANNELS = {
	EXPORT: "astravia:diagnostics:export",
	GET_LOG_DIR: "astravia:diagnostics:get-log-dir",
	LOG_RENDERER_EVENT: "astravia:diagnostics:log-renderer-event",
} as const;

export { DIAGNOSTICS_CHANNELS };

export interface DiagnosticsExportOptions {
	/** 系统保存对话框的标题，由界面按当前语言传入。 */
	readonly dialogTitle?: string;
}

export type DiagnosticsExportResult =
	| { readonly canceled: true }
	| { readonly canceled: false; readonly zipPath: string };

export interface DiagnosticsExportDeps {
	/** 让用户选保存位置；取消时返回 null。 */
	readonly chooseSavePath: (defaultPath: string) => Promise<string | null>;
	/** 打包到临时位置，返回临时 zip 路径。 */
	readonly buildBundle: () => Promise<string>;
	readonly copyFile: (from: string, to: string) => Promise<void>;
	readonly removeFile: (path: string) => Promise<void>;
	readonly defaultPath: string;
}

/**
 * 先问保存位置再打包：用户取消就什么都不做。
 *
 * 打包落在临时目录，写完整后才拷到用户选的位置——中途失败时那里不会留下半截文件，
 * 也不会因为「已经弹过保存对话框」而让人误以为导出成功了。
 */
export async function exportDiagnosticsWithSaveDialog(deps: DiagnosticsExportDeps): Promise<DiagnosticsExportResult> {
	const chosen = await deps.chooseSavePath(deps.defaultPath);
	if (!chosen) return { canceled: true };
	const zipPath = extname(chosen).toLowerCase() === ".zip" ? chosen : `${chosen}.zip`;
	const tempPath = await deps.buildBundle();
	try {
		await deps.copyFile(tempPath, zipPath);
	} finally {
		await deps.removeFile(tempPath).catch(() => {});
	}
	return { canceled: false, zipPath };
}

function parseExportOptions(value: unknown): DiagnosticsExportOptions {
	if (typeof value !== "object" || value === null) return {};
	const title = (value as { dialogTitle?: unknown }).dialogTitle;
	return typeof title === "string" && title.trim() ? { dialogTitle: title.trim().slice(0, 200) } : {};
}

export function registerDiagnosticsIpc(): () => void {
	ipcMain.handle(DIAGNOSTICS_CHANNELS.EXPORT, async (event, rawOptions: unknown): Promise<DiagnosticsExportResult> => {
		const options = parseExportOptions(rawOptions);
		const owner = BrowserWindow.fromWebContents(event.sender);
		return exportDiagnosticsWithSaveDialog({
			defaultPath: join(app.getPath("downloads"), diagnosticsBundleFileName()),
			chooseSavePath: async (defaultPath) => {
				const dialogOptions: SaveDialogOptions = {
					...(options.dialogTitle ? { title: options.dialogTitle } : {}),
					defaultPath,
					filters: [{ name: "Zip", extensions: ["zip"] }],
					properties: ["createDirectory", "showOverwriteConfirmation"],
				};
				const result = owner
					? await dialog.showSaveDialog(owner, dialogOptions)
					: await dialog.showSaveDialog(dialogOptions);
				return result.canceled || !result.filePath ? null : result.filePath;
			},
			buildBundle: async () => (await buildDiagnosticsBundle()).zipPath,
			copyFile: (from, to) => copyFile(from, to),
			removeFile: (path) => rm(path, { force: true }),
		});
	});

	ipcMain.handle(DIAGNOSTICS_CHANNELS.GET_LOG_DIR, (): string => getAppLogBaseDir());

	// 渲染层诊断事件（long task 探针等）经此落进诊断日志，随「导出诊断包」一起回收。
	// scope 只用于归类（如 "long-task"），主进程不信任渲染层的任意内容，先做长度钳制。
	ipcMain.handle(DIAGNOSTICS_CHANNELS.LOG_RENDERER_EVENT, (_event, scope: unknown, fields: unknown): void => {
		if (typeof scope !== "string" || scope.length === 0 || scope.length > 64) return;
		writeAppLog("warn", `renderer:${scope}`, fields);
	});

	return () => {
		ipcMain.removeHandler(DIAGNOSTICS_CHANNELS.EXPORT);
		ipcMain.removeHandler(DIAGNOSTICS_CHANNELS.GET_LOG_DIR);
		ipcMain.removeHandler(DIAGNOSTICS_CHANNELS.LOG_RENDERER_EVENT);
	};
}
