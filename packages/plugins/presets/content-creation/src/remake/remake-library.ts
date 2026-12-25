import type { ContentCreationPluginRuntime } from "../plugin/runtime";

/** Local (self-built) character library entry. Persisted in plugin-level storage. */
export interface RemakeLibraryItem {
	readonly id: string;
	readonly name: string;
	readonly imageUrl: string;
	readonly source: "ai" | "upload";
	readonly createdAt: string;
}

const STORAGE_KEY = "remake-character-library.json";
const MAX_ITEMS = 60;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isLibraryItem(value: unknown): value is RemakeLibraryItem {
	return (
		isRecord(value) &&
		typeof value.id === "string" &&
		typeof value.name === "string" &&
		typeof value.imageUrl === "string" &&
		value.imageUrl.length > 0 &&
		(value.source === "ai" || value.source === "upload") &&
		typeof value.createdAt === "string"
	);
}

/** Validate raw storage data; unknown/invalid shapes fall back to an empty library. */
export function parseRemakeLibrary(value: unknown): RemakeLibraryItem[] {
	if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.items)) return [];
	return value.items.filter(isLibraryItem).map((item) => ({
		id: item.id,
		name: item.name,
		imageUrl: item.imageUrl,
		source: item.source,
		createdAt: item.createdAt,
	}));
}

function canStore(runtime: ContentCreationPluginRuntime): boolean {
	return typeof runtime.readPluginJson === "function" && typeof runtime.writePluginJson === "function";
}

export async function loadRemakeLibrary(runtime: ContentCreationPluginRuntime): Promise<RemakeLibraryItem[]> {
	if (!canStore(runtime)) return [];
	try {
		return parseRemakeLibrary(await runtime.readPluginJson(STORAGE_KEY));
	} catch {
		return [];
	}
}

export async function saveRemakeLibrary(
	runtime: ContentCreationPluginRuntime,
	items: readonly RemakeLibraryItem[],
): Promise<RemakeLibraryItem[]> {
	const next = items.slice(0, MAX_ITEMS);
	if (canStore(runtime)) {
		await runtime.writePluginJson(STORAGE_KEY, { version: 1, items: next });
	}
	return next;
}

/** Add an item unless an entry with the same image already exists. Returns the next list. */
export async function addRemakeLibraryItem(
	runtime: ContentCreationPluginRuntime,
	current: readonly RemakeLibraryItem[],
	item: RemakeLibraryItem,
): Promise<RemakeLibraryItem[]> {
	if (current.some((entry) => entry.imageUrl === item.imageUrl)) return [...current];
	return await saveRemakeLibrary(runtime, [item, ...current]);
}
