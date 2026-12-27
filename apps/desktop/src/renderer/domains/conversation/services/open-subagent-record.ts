import { loadSessionViewerPage } from "../../../route-page-loaders";
import { prefetchViewerPreview } from "./viewer-preview-cache";

/**
 * 点击「查看记录」时立刻开始预取记录首屏与查看页代码，但不等待：
 * 调用方同步跳转，查看页首帧复用同一份预取（在途预取也会合并），切页不再等 IPC。
 */
export function prepareSubagentRecord(path: string): void {
	void prefetchViewerPreview(path);
	void loadSessionViewerPage().catch(() => undefined);
}
