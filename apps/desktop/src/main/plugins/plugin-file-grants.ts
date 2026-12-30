import { randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import { basename, isAbsolute, resolve } from "node:path";
import type { PluginFsGrant, PluginFsGrantAccess } from "@astravia-org/plugin-sdk";
import { asRecord, PluginHostJsonStore } from "./plugin-host-json-store.js";

export interface PluginFileGrantRecord {
	readonly grantId: string;
	readonly kind: "directory" | "file";
	readonly path: string;
	readonly access: PluginFsGrantAccess;
	readonly grantedAt: string;
}

interface FileGrantState {
	readonly version: 1;
	readonly plugins: Readonly<Record<string, readonly PluginFileGrantRecord[]>>;
}

function parseRecord(value: unknown): PluginFileGrantRecord[] {
	const raw = asRecord(value);
	if (typeof raw.grantId !== "string" || typeof raw.path !== "string" || !isAbsolute(raw.path)) return [];
	if (raw.kind !== "directory" && raw.kind !== "file") return [];
	return [
		{
			grantId: raw.grantId,
			kind: raw.kind,
			path: raw.path,
			// 看不懂的取值按最小权限处理。
			access: raw.access === "write" ? "write" : "read",
			grantedAt: typeof raw.grantedAt === "string" ? raw.grantedAt : "",
		},
	];
}

function parseState(raw: unknown): FileGrantState {
	return {
		version: 1,
		plugins: Object.fromEntries(
			Object.entries(asRecord(asRecord(raw).plugins)).map(([pluginId, grants]) => [
				pluginId,
				Array.isArray(grants) ? grants.flatMap(parseRecord) : [],
			]),
		),
	};
}

/**
 * 用户在系统选择框里授给**某一个插件**的目录与文件（ADR-0199）。
 *
 * 不进入全局的项目授权根：那一份由所有插件共用，写进去等于同时授权给每个有 `fs.read` 的插件。
 */
export class PluginFileGrants {
	private readonly store: PluginHostJsonStore<FileGrantState>;

	constructor(
		filePath: string,
		private readonly onChanged: (pluginId: string) => void = () => undefined,
	) {
		this.store = new PluginHostJsonStore(filePath, parseState);
	}

	/** 同一路径重复选择沿用原来的 id；选了可写就升级，不会因为再选一次只读而降级。 */
	add(pluginId: string, input: Pick<PluginFileGrantRecord, "kind" | "path" | "access">): PluginFsGrant {
		const path = resolve(input.path);
		const existing = this.records(pluginId).find((grant) => grant.path === path && grant.kind === input.kind);
		const grant: PluginFileGrantRecord = {
			grantId: existing?.grantId ?? randomUUID(),
			kind: input.kind,
			path,
			access: existing?.access === "write" ? "write" : input.access,
			grantedAt: existing?.grantedAt ?? new Date().toISOString(),
		};
		this.replace(pluginId, [...this.records(pluginId).filter((entry) => entry.grantId !== grant.grantId), grant]);
		return toPluginGrant(grant);
	}

	list(pluginId: string): PluginFsGrant[] {
		return this.records(pluginId).map(toPluginGrant);
	}

	remove(pluginId: string, grantId: string): void {
		const remaining = this.records(pluginId).filter((grant) => grant.grantId !== grantId);
		if (remaining.length !== this.records(pluginId).length) this.replace(pluginId, remaining);
	}

	clear(pluginId: string): void {
		if (this.records(pluginId).length > 0) this.replace(pluginId, []);
	}

	/** 插件按这种方式访问文件时额外放行的位置。 */
	roots(pluginId: string, access: PluginFsGrantAccess): readonly string[] {
		return this.records(pluginId)
			.filter((grant) => access === "read" || grant.access === "write")
			.map((grant) => grant.path);
	}

	private records(pluginId: string): readonly PluginFileGrantRecord[] {
		const { plugins } = this.store.read();
		return Object.hasOwn(plugins, pluginId) ? plugins[pluginId] : [];
	}

	private replace(pluginId: string, grants: readonly PluginFileGrantRecord[]): void {
		this.store.update((state) => {
			const { [pluginId]: _previous, ...others } = state.plugins;
			return { version: 1, plugins: grants.length > 0 ? { ...others, [pluginId]: grants } : others };
		});
		this.onChanged(pluginId);
	}
}

function toPluginGrant(grant: PluginFileGrantRecord): PluginFsGrant {
	return {
		grantId: grant.grantId,
		kind: grant.kind,
		path: grant.path,
		name: basename(grant.path) || grant.path,
		access: grant.access,
		available: isAvailable(grant),
	};
}

/** 目录被移走或外接磁盘没接时，授权还在但暂时用不了。 */
function isAvailable(grant: PluginFileGrantRecord): boolean {
	try {
		const stats = statSync(grant.path);
		return grant.kind === "directory" ? stats.isDirectory() : stats.isFile();
	} catch {
		return false;
	}
}
