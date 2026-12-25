import type { PluginStorageApi } from "@astravia-org/plugin-sdk";

export interface ContentProjectRegistryEntry {
	readonly cwd: string;
	readonly projectId: string;
	readonly title: string;
	readonly revision: number;
	readonly updatedAt: string;
}

export type ContentProjectRegistryRecord = Omit<ContentProjectRegistryEntry, "updatedAt"> & {
	readonly updatedAt?: string;
};

const REGISTRY_STORAGE_KEY = "project-registry.json";
const MAX_REGISTRY_ENTRIES = 200;

export class ContentProjectRegistry {
	private queue: Promise<void> = Promise.resolve();

	constructor(private readonly storage: Pick<PluginStorageApi, "readFile" | "writeFile">) {}

	async list(): Promise<ContentProjectRegistryEntry[]> {
		let stored: unknown;
		try {
			const raw = await this.storage.readFile(REGISTRY_STORAGE_KEY, "utf8");
			stored = raw === null ? null : (JSON.parse(raw) as unknown);
		} catch {
			return [];
		}
		if (!Array.isArray(stored)) return [];
		return stored
			.filter(isRegistryEntry)
			.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
	}

	record(entry: ContentProjectRegistryRecord): Promise<void> {
		const task = this.queue.then(
			() => this.writeEntry(entry),
			() => this.writeEntry(entry),
		);
		this.queue = task.catch(() => undefined);
		return task;
	}

	private async writeEntry(entry: ContentProjectRegistryRecord): Promise<void> {
		const normalized: ContentProjectRegistryEntry = {
			cwd: entry.cwd,
			projectId: entry.projectId,
			title: entry.title.trim() || "Untitled",
			revision: entry.revision,
			updatedAt: entry.updatedAt ?? new Date().toISOString(),
		};
		const existing = await this.list();
		const next = [
			normalized,
			...existing.filter(
				(candidate) => candidate.cwd !== normalized.cwd || candidate.projectId !== normalized.projectId,
			),
		].slice(0, MAX_REGISTRY_ENTRIES);
		await this.storage.writeFile(REGISTRY_STORAGE_KEY, JSON.stringify(next, null, 2), "utf8");
	}

	remove(cwd: string, projectId?: string): Promise<void> {
		const task = this.queue.then(
			() => this.removeEntry(cwd, projectId),
			() => this.removeEntry(cwd, projectId),
		);
		this.queue = task.catch(() => undefined);
		return task;
	}

	private async removeEntry(cwd: string, projectId?: string): Promise<void> {
		const existing = await this.list();
		const next = existing.filter(
			(candidate) => !(candidate.cwd === cwd && (projectId === undefined || candidate.projectId === projectId)),
		);
		if (next.length === existing.length) return;
		await this.storage.writeFile(REGISTRY_STORAGE_KEY, JSON.stringify(next, null, 2), "utf8");
	}
}

const sharedRegistries = new WeakMap<object, ContentProjectRegistry>();

/** One registry per plugin storage instance so concurrent writers share the same queue. */
export function getContentProjectRegistry(
	storage: Pick<PluginStorageApi, "readFile" | "writeFile">,
): ContentProjectRegistry {
	if (typeof storage !== "object" || storage === null) return new ContentProjectRegistry(storage);
	const key = storage as unknown as object;
	const existing = sharedRegistries.get(key);
	if (existing) return existing;
	const registry = new ContentProjectRegistry(storage);
	sharedRegistries.set(key, registry);
	return registry;
}

function isRegistryEntry(value: unknown): value is ContentProjectRegistryEntry {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	const record = value as Record<string, unknown>;
	return (
		typeof record.cwd === "string" &&
		typeof record.projectId === "string" &&
		typeof record.title === "string" &&
		typeof record.revision === "number" &&
		typeof record.updatedAt === "string"
	);
}
