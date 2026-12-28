import { readJsonFile, writeJsonFile } from "@astravia-org/plugin-sdk";
import type { PluginStorageApi } from "@astravia-org/plugin-sdk";
import type { FarsightExecutionRecord } from "./model";

const KEY_PREFIX = "executions/";

function recordKey(id: string): string {
	return `${KEY_PREFIX}${id}.json`;
}

export interface FarsightRepository {
	/** 全部执行记录，按开始时间倒序。 */
	list(): Promise<FarsightExecutionRecord[]>;
	save(record: FarsightExecutionRecord): Promise<void>;
	read(id: string): Promise<FarsightExecutionRecord | null>;
}

export function createFarsightRepository(storage: PluginStorageApi): FarsightRepository {
	return {
		async list() {
			const keys = (await storage.list("executions")).filter((key) => key.endsWith(".json"));
			const records = await Promise.all(keys.map((key) => readJsonFile<FarsightExecutionRecord>(storage, key)));
			return records
				.filter((record): record is FarsightExecutionRecord => record !== null)
				.sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1));
		},
		async save(record) {
			await writeJsonFile(storage, recordKey(record.id), record);
		},
		async read(id) {
			return readJsonFile<FarsightExecutionRecord>(storage, recordKey(id));
		},
	};
}

let currentRepository: FarsightRepository | null = null;

/** 插件激活时注入；组件只读，不拥有仓库生命周期。 */
export function setFarsightRepository(repository: FarsightRepository | null): void {
	currentRepository = repository;
}

export function getFarsightRepository(): FarsightRepository | null {
	return currentRepository;
}
