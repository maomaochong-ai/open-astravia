import type { StorageCleanFailure, StorageCleanResult, StorageScan } from "../../shared/storage.js";

export type { StorageCandidate, StorageCleanResult, StorageNode, StorageScan } from "../../shared/storage.js";

export interface DesktopStorageApi {
	/** 完整扫描 Astravia 数据目录，通常需要数秒到十几秒。 */
	scan(): Promise<StorageScan>;
	/** 最近一次仍然有效的扫描；没有时为 null。 */
	getLastScan(): Promise<StorageScan | null>;
	/** 设置页清理：主进程只接受无需判断即可清理的条目。 */
	clean(ids: string[]): Promise<StorageCleanResult>;
	/** 把扫描列出的整个对话目录或项目移到系统废纸篓；成功返回 null，否则返回没有删除的原因。 */
	trashOwner(path: string): Promise<StorageCleanFailure | null>;
}
