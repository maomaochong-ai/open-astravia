import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { access, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { TreeSnapshot } from "@astravia/agent-swarm";
import { snapshotFingerprint } from "./swarm-landing.js";

/**
 * 树快照的外部存储：蜂巢状态记录只保存快照引用，不把整棵文件内容写进会话文档。
 * 引用就是快照的内容指纹，同一份基准快照被多只工蜂共用时只落盘一次。
 */
export interface SwarmSnapshotStore {
	/** 保存快照并返回引用。 */
	save(snapshot: TreeSnapshot): Promise<string>;
	/** 按引用取回快照；文件缺失或损坏时返回 undefined。 */
	load(ref: string): TreeSnapshot | undefined;
}

/**
 * 以内容指纹分文件存放快照的实现：`<directory>/<sha256>.json`。
 * 保存是异步的，避免上百 MB 的快照序列化与落盘阻塞主进程；读取保持同步，
 * 因为会话状态的读取路径（重启后从会话文档恢复蜂巢）本身是同步的。
 */
export class FileSwarmSnapshotStore implements SwarmSnapshotStore {
	private readonly saved = new WeakMap<TreeSnapshot, Promise<string>>();
	private readonly loaded = new Map<string, TreeSnapshot | undefined>();

	constructor(private readonly directory: string) {}

	save(snapshot: TreeSnapshot): Promise<string> {
		const known = this.saved.get(snapshot);
		if (known) return known;
		const ref = snapshotFingerprint(snapshot);
		const pending = this.writeIfMissing(ref, snapshot).catch((error: unknown) => {
			// 失败不缓存，下次保存同一对象还能重试。
			this.saved.delete(snapshot);
			throw error;
		});
		this.saved.set(snapshot, pending);
		return pending;
	}

	private async writeIfMissing(ref: string, snapshot: TreeSnapshot): Promise<string> {
		const file = this.fileFor(ref);
		try {
			await access(file);
			return ref;
		} catch {
			// 还没有落盘过这份内容，继续写入。
		}
		await mkdir(this.directory, { recursive: true });
		const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
		try {
			await writeFile(temporary, JSON.stringify({ files: snapshot.files }), "utf8");
			await rename(temporary, file);
		} catch (error) {
			await rm(temporary, { force: true });
			// 并发保存同一内容时，另一个写入者可能已经抢先完成。
			if (existsSync(file)) return ref;
			throw error;
		}
		return ref;
	}

	load(ref: string): TreeSnapshot | undefined {
		if (this.loaded.has(ref)) return this.loaded.get(ref);
		let snapshot: TreeSnapshot | undefined;
		try {
			const parsed: unknown = JSON.parse(readFileSync(this.fileFor(ref), "utf8"));
			if (isTreeSnapshot(parsed)) snapshot = { files: { ...parsed.files } };
		} catch {
			snapshot = undefined;
		}
		this.loaded.set(ref, snapshot);
		return snapshot;
	}

	private fileFor(ref: string): string {
		// 引用来自持久化文档，只接受内容指纹字符，避免拼出目录外的路径。
		if (!/^[a-f0-9]{8,128}$/.test(ref)) throw new Error(`Invalid swarm snapshot ref: ${ref}`);
		return join(this.directory, `${ref}.json`);
	}
}

function isTreeSnapshot(value: unknown): value is TreeSnapshot {
	if (typeof value !== "object" || value === null) return false;
	const files = (value as { files?: unknown }).files;
	if (typeof files !== "object" || files === null || Array.isArray(files)) return false;
	for (const content of Object.values(files as Record<string, unknown>)) {
		if (typeof content !== "string") return false;
	}
	return true;
}
