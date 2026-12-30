import type { PluginScheduleStatus } from "@astravia-org/plugin-sdk";
import { asRecord, PluginHostJsonStore } from "./plugin-host-json-store.js";

export interface PluginScheduleRecord {
	/** 首次注册的时间；还没运行过的任务从这里开始算下一次。 */
	readonly since: number;
	readonly lastStartedAt: number | null;
	readonly lastFinishedAt: number | null;
	readonly lastStatus: Exclude<PluginScheduleStatus["lastStatus"], "interrupted">;
	readonly lastError: string | null;
	readonly disabled: boolean;
}

type PluginRecords = Readonly<Record<string, PluginScheduleRecord>>;
interface ScheduleState {
	readonly version: 1;
	readonly plugins: Readonly<Record<string, PluginRecords>>;
}

function asTime(value: unknown): number | null {
	return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function parseRecord(value: unknown): PluginScheduleRecord {
	const raw = asRecord(value);
	const status = raw.lastStatus;
	return {
		since: asTime(raw.since) ?? 0,
		lastStartedAt: asTime(raw.lastStartedAt),
		lastFinishedAt: asTime(raw.lastFinishedAt),
		lastStatus: status === "success" || status === "failed" || status === "cancelled" ? status : null,
		lastError: typeof raw.lastError === "string" ? raw.lastError : null,
		disabled: raw.disabled === true,
	};
}

function mapValues<T>(value: unknown, parse: (entry: unknown) => T): Record<string, T> {
	return Object.fromEntries(Object.entries(asRecord(value)).map(([key, entry]) => [key, parse(entry)]));
}

/** 定时任务的运行记录与用户开关，按插件与任务 id 保存。 */
export class PluginScheduleStore {
	private readonly store: PluginHostJsonStore<ScheduleState>;

	constructor(filePath: string) {
		this.store = new PluginHostJsonStore(filePath, (raw) => ({
			version: 1,
			plugins: mapValues(asRecord(raw).plugins, (records) => mapValues(records, parseRecord)),
		}));
	}

	get(pluginId: string, taskId: string): PluginScheduleRecord | undefined {
		const records = this.records(pluginId);
		return Object.hasOwn(records, taskId) ? records[taskId] : undefined;
	}

	update(pluginId: string, taskId: string, patch: Partial<PluginScheduleRecord>): void {
		const current = this.get(pluginId, taskId) ?? parseRecord({});
		this.write(pluginId, { ...this.records(pluginId), [taskId]: { ...current, ...patch } });
	}

	clear(pluginId: string): void {
		if (Object.keys(this.records(pluginId)).length > 0) this.write(pluginId, {});
	}

	private records(pluginId: string): PluginRecords {
		const { plugins } = this.store.read();
		return Object.hasOwn(plugins, pluginId) ? plugins[pluginId] : {};
	}

	private write(pluginId: string, records: PluginRecords): void {
		this.store.update((state) => {
			const { [pluginId]: _previous, ...others } = state.plugins;
			return {
				version: 1,
				plugins: Object.keys(records).length > 0 ? { ...others, [pluginId]: records } : others,
			};
		});
	}
}
