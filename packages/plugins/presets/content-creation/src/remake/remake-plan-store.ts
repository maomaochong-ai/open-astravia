import type { RemakePlan } from "./remake-plan";
import type { RemakeProjectNodeMap } from "./remake-project";

const REMAKE_PLANS_STORAGE_KEY = "remake-plans.json";

export type RemakeSourceKind = "sample" | "story" | "link" | "upload";

export interface StoredRemakeSource {
	readonly kind: RemakeSourceKind;
	readonly title: string;
	readonly summary?: string;
	readonly aspectRatio?: string;
	readonly durationSec?: number;
	readonly coverUrl?: string;
	readonly sampleId?: string;
}

export interface StoredRemakeModelRef {
	readonly providerId: string;
	readonly modelId: string;
}

/** How a shot video node is generated: first frame (image-to-video) or pure text-to-video. */
export type RemakeShotSource = "image-to-video" | "text-to-video";

/** Local generation model choices persisted for a remake session (optional; old records omit it). */
export interface StoredRemakeSettings {
	readonly imageModel?: StoredRemakeModelRef;
	readonly videoModel?: StoredRemakeModelRef;
	readonly shotSource?: RemakeShotSource;
}

export interface StoredRemakeWorkflow {
	readonly projectId?: string;
	readonly nodeCount: number;
	readonly appliedAt: string;
	readonly nodeIds?: readonly string[];
	readonly nodeMap?: RemakeProjectNodeMap;
}

export type StoredRemakeRunStatus = "draft" | "ready";

export interface StoredRemakeRun {
	readonly runId: string;
	readonly adaptedTitle: string;
	readonly logline?: string;
	readonly createdAt: string;
	readonly plan?: RemakePlan;
	readonly status?: StoredRemakeRunStatus;
	readonly workflow?: StoredRemakeWorkflow;
}

export interface StoredRemakePlan {
	readonly id: string;
	readonly name: string;
	readonly plan: RemakePlan;
	readonly updatedAt: string;
	readonly coverUrl?: string;
	readonly source?: StoredRemakeSource;
	readonly runs?: readonly StoredRemakeRun[];
	readonly activeRunId?: string;
	readonly workflow?: StoredRemakeWorkflow;
	readonly settings?: StoredRemakeSettings;
}

export interface RemakePlanStoragePorts {
	readJson(key: string): Promise<unknown>;
	writeJson(key: string, value: unknown): Promise<void>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRemakePlan(value: unknown): value is RemakePlan {
	return (
		isRecord(value) &&
		typeof value.adaptedTitle === "string" &&
		typeof value.logline === "string" &&
		typeof value.aspectRatio === "string" &&
		Array.isArray(value.characters) &&
		Array.isArray(value.scenes) &&
		Array.isArray(value.shots)
	);
}

function isStoredRemakePlan(value: unknown): value is StoredRemakePlan {
	return (
		isRecord(value) &&
		typeof value.id === "string" &&
		typeof value.name === "string" &&
		typeof value.updatedAt === "string" &&
		(value.coverUrl === undefined || typeof value.coverUrl === "string") &&
		isRemakePlan(value.plan)
	);
}

function parseStorage(value: unknown): Record<string, StoredRemakePlan[]> {
	if (!isRecord(value) || value.version !== 1 || !isRecord(value.plansByWorkspace)) return {};
	const result: Record<string, StoredRemakePlan[]> = {};
	for (const [cwd, plans] of Object.entries(value.plansByWorkspace)) {
		if (!Array.isArray(plans)) continue;
		result[cwd] = plans.filter(isStoredRemakePlan);
	}
	return result;
}

export class ContentRemakePlanStore {
	constructor(private readonly ports: RemakePlanStoragePorts) {}

	async load(cwd: string): Promise<StoredRemakePlan[]> {
		const storage = parseStorage(await this.ports.readJson(REMAKE_PLANS_STORAGE_KEY).catch(() => null));
		return storage[cwd] ?? [];
	}

	async save(cwd: string, plans: readonly StoredRemakePlan[]): Promise<void> {
		const storage = parseStorage(await this.ports.readJson(REMAKE_PLANS_STORAGE_KEY).catch(() => null));
		storage[cwd] = plans.filter(isStoredRemakePlan);
		await this.ports.writeJson(REMAKE_PLANS_STORAGE_KEY, {
			version: 1,
			plansByWorkspace: storage,
		});
	}
}
