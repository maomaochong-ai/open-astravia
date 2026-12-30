import { readFileSync, statSync } from "node:fs";
import { atomicWriteJSON } from "@astravia/toolkit/atomic-write";

/**
 * 插件宿主服务的小型 JSON 状态文件。正式版与开发版可能同时使用同一个 `~/.astravia`，
 * 所以每次读取都按修改时间判断要不要重新加载，写入前也基于最新内容修改。
 */
export class PluginHostJsonStore<T extends object> {
	private cached: { readonly stamp: string; readonly value: T } | undefined;

	constructor(
		private readonly filePath: string,
		private readonly parse: (raw: unknown) => T,
	) {}

	read(): T {
		const stamp = this.stamp();
		if (this.cached?.stamp === stamp) return this.cached.value;
		const value = this.parse(stamp === "missing" ? undefined : this.readRaw());
		this.cached = { stamp, value };
		return value;
	}

	update(change: (current: T) => T): T {
		const next = change(this.read());
		atomicWriteJSON(this.filePath, next);
		this.cached = { stamp: this.stamp(), value: next };
		return next;
	}

	private readRaw(): unknown {
		try {
			return JSON.parse(readFileSync(this.filePath, "utf8")) as unknown;
		} catch {
			return undefined;
		}
	}

	private stamp(): string {
		try {
			const { mtimeMs, size } = statSync(this.filePath);
			return `${mtimeMs}:${size}`;
		} catch {
			return "missing";
		}
	}
}

export function asRecord(value: unknown): Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};
}
