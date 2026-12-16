import { readJsonFile, writeJsonFile } from "@astravia-org/plugin-sdk";
import type { PluginStorageApi, PluginStoredBlobRef } from "@astravia-org/plugin-sdk";

/**
 * 视频产物引用。`rootId` 把同一段视频的后续生成版本归到同一谱系，
 * 供消息卡片版本滑动条与生视频历史分组共用。
 */
export interface PluginVideoRef {
	id: string;
	url: string;
	mimeType?: string;
	providerId?: string;
	rootId: string;
}

interface VideoRecord {
	id: string;
	rootId: string;
	parent?: string;
	sessionId?: string;
	createdAt: string;
	mimeType: string;
	providerId?: string;
}

export interface PersistVideoMetadata {
	rootId?: string;
	parent?: string;
	sessionId?: string;
	providerId?: string;
}

export interface VideoRepository {
	persist(blob: PluginStoredBlobRef, metadata: PersistVideoMetadata): Promise<PluginVideoRef>;
	read(id: string): Promise<PluginStoredBlobRef | null>;
	lineage(videoId: string): Promise<PluginVideoRef[]>;
	sessionLineages(sessionId: string): Promise<PluginVideoRef[][]>;
}

function recordKey(id: string): string {
	return `records/${id}.json`;
}

async function toRef(storage: PluginStorageApi, record: VideoRecord): Promise<PluginVideoRef | null> {
	const blob = await storage.getBlobRef(record.id);
	if (!blob) return null;
	return {
		id: record.id,
		url: blob.url,
		mimeType: record.mimeType,
		...(record.providerId ? { providerId: record.providerId } : {}),
		rootId: record.rootId,
	};
}

export function createVideoRepository(storage: PluginStorageApi): VideoRepository {
	const readRecords = async (): Promise<VideoRecord[]> => {
		const keys = (await storage.list("records")).filter((key) => key.endsWith(".json"));
		const records = await Promise.all(keys.map((key) => readJsonFile<VideoRecord>(storage, key)));
		return records.filter((record): record is VideoRecord => record !== null);
	};

	return {
		async persist(blob, metadata) {
			const record: VideoRecord = {
				id: blob.id,
				rootId: metadata.rootId ?? blob.id,
				...(metadata.parent ? { parent: metadata.parent } : {}),
				...(metadata.sessionId ? { sessionId: metadata.sessionId } : {}),
				createdAt: new Date().toISOString(),
				mimeType: blob.mimeType,
				...(metadata.providerId ? { providerId: metadata.providerId } : {}),
			};
			await writeJsonFile(storage, recordKey(record.id), record);
			return {
				id: record.id,
				url: blob.url,
				mimeType: record.mimeType,
				...(record.providerId ? { providerId: record.providerId } : {}),
				rootId: record.rootId,
			};
		},
		async read(id) {
			const record = await readJsonFile<VideoRecord>(storage, recordKey(id));
			if (!record) return null;
			return storage.getBlobRef(record.id);
		},
		async lineage(videoId) {
			const records = await readRecords();
			const source = records.find((record) => record.id === videoId);
			if (!source) return [];
			const refs = await Promise.all(
				records
					.filter((record) => record.rootId === source.rootId)
					.sort((left, right) => left.createdAt.localeCompare(right.createdAt))
					.map((record) => toRef(storage, record)),
			);
			return refs.filter((ref): ref is PluginVideoRef => ref !== null);
		},
		async sessionLineages(sessionId) {
			const records = await readRecords();
			const roots = new Set(
				records
					.filter((record) => record.sessionId === sessionId)
					.map((record) => record.rootId),
			);
			const lineages = await Promise.all(
				Array.from(roots).map(async (rootId) => {
					const members = records
						.filter((record) => record.rootId === rootId)
						.sort((left, right) => left.createdAt.localeCompare(right.createdAt));
					const refs = await Promise.all(members.map((record) => toRef(storage, record)));
					return {
						latest: members.at(-1)?.createdAt ?? "",
						refs: refs.filter((ref): ref is PluginVideoRef => ref !== null),
					};
				}),
			);
			return lineages
				.sort((left, right) => right.latest.localeCompare(left.latest))
				.map((lineage) => lineage.refs);
		},
	};
}
