/** 导出诊断包时传给主进程的参数：只有保存对话框标题需要按语言给。 */
export interface DiagnosticsExportOptions {
	readonly dialogTitle?: string;
}

export type DiagnosticsExportResult =
	| { readonly canceled: true }
	| { readonly canceled: false; readonly zipPath: string };

export interface DesktopDiagnosticsApi {
	/** 由主进程弹系统保存对话框；用户取消时返回 canceled。 */
	exportDiagnosticsPackage(options?: DiagnosticsExportOptions): Promise<DiagnosticsExportResult>;
	getLogDir(): Promise<string>;
	/** 渲染层诊断事件（long task 探针等）交主进程写进诊断日志，随导出包回收。 */
	logRendererEvent(scope: string, fields: unknown): Promise<void>;
}
