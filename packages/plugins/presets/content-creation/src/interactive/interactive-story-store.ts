import type { InteractiveStoryDocument } from "./types";
import { isNewInteractiveStoryDocument, migrateLegacyStory } from "./migrate";

const INTERACTIVE_STORIES_STORAGE_KEY = "interactive-stories.json";

type InteractiveStoryStorage = Record<string, InteractiveStoryDocument[]>;

export interface ContentInteractiveStoryStoragePorts {
	readJson(key: string): Promise<unknown>;
	writeJson(key: string, value: unknown): Promise<void>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isInteractiveStoryDocument(value: unknown): value is InteractiveStoryDocument {
	return isNewInteractiveStoryDocument(value);
}

function parseStorage(value: unknown, projectName?: string): InteractiveStoryStorage {
	if (!isRecord(value) || value.version !== 1 || !isRecord(value.storiesByWorkspace)) return {};
	const result: InteractiveStoryStorage = {};
	for (const [cwd, stories] of Object.entries(value.storiesByWorkspace)) {
		if (!Array.isArray(stories)) continue;
		const migrated: InteractiveStoryDocument[] = [];
		for (const entry of stories) {
			if (isNewInteractiveStoryDocument(entry)) {
				migrated.push(entry);
				continue;
			}
			const legacy = migrateLegacyStory(entry, projectName);
			if (legacy) migrated.push(legacy);
		}
		result[cwd] = migrated;
	}
	return result;
}

export class ContentInteractiveStoryStore {
	constructor(private readonly ports: ContentInteractiveStoryStoragePorts) {}

	async load(cwd: string, projectName?: string): Promise<InteractiveStoryDocument[]> {
		const storage = parseStorage(
			await this.ports.readJson(INTERACTIVE_STORIES_STORAGE_KEY).catch(() => null),
			projectName,
		);
		return storage[cwd] ?? [];
	}

	async save(cwd: string, stories: readonly InteractiveStoryDocument[]): Promise<void> {
		const storage = parseStorage(await this.ports.readJson(INTERACTIVE_STORIES_STORAGE_KEY).catch(() => null));
		storage[cwd] = stories.filter(isNewInteractiveStoryDocument);
		await this.ports.writeJson(INTERACTIVE_STORIES_STORAGE_KEY, {
			version: 1,
			storiesByWorkspace: storage,
		});
	}
}
