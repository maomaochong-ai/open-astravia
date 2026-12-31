import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { getAstraviaHomePath } from "@astravia/action-rpc";
import type { TeamSessionDocument } from "@astravia/agent-team";
import type {
	ConversationOwnershipCatalogPort,
	ConversationOwnershipRecord,
} from "../conversations/conversation-ownership-catalog.js";
import {
	CONVERSATION_OWNERSHIP_CATALOG_PATH,
	conversationOwnershipCatalog,
} from "../conversations/conversation-ownership-catalog.js";
import { type LegacyTeamSessionSource, listLegacyTeamSessionDocuments } from "./team-session-legacy-source.js";

const backfills = new WeakMap<ConversationOwnershipCatalogPort, Promise<void>>();
/** 旧版团队会话一次性回填完成的落盘标记：避免每次启动重扫大目录，拖慢侧栏会话列表。 */
const BACKFILL_MARKER_PATH = join(getAstraviaHomePath(), "desktop-app", "agent-teams", "ownership-backfill.v1.done");
const DEFAULT_LEGACY_TEAM_SOURCE: LegacyTeamSessionSource = { list: () => listLegacyTeamSessionDocuments() };

interface LegacyBackfillMarker {
	readonly version: 1;
	readonly recordCount: number;
}

async function isLegacyBackfillComplete(): Promise<boolean> {
	try {
		const marker = JSON.parse(await readFile(BACKFILL_MARKER_PATH, "utf8")) as Partial<LegacyBackfillMarker> | null;
		if (!marker || marker.version !== 1 || typeof marker.recordCount !== "number") return false;
		// 没有任何旧版团队会话时 register([]) 不会创建归属目录文件；此时标记本身即证明回填完成。
		if (marker.recordCount === 0) return true;
		await access(CONVERSATION_OWNERSHIP_CATALOG_PATH);
		return true;
	} catch {
		return false;
	}
}

async function markLegacyBackfillComplete(recordCount: number): Promise<void> {
	try {
		await mkdir(dirname(BACKFILL_MARKER_PATH), { recursive: true });
		const marker: LegacyBackfillMarker = { version: 1, recordCount };
		await writeFile(BACKFILL_MARKER_PATH, `${JSON.stringify(marker)}\n`, "utf8");
	} catch {
		// 标记写不进去只影响下次启动的速度，不影响本次回填结果。
	}
}

export function agentTeamConversationOwnershipRecords(
	session: TeamSessionDocument,
): readonly ConversationOwnershipRecord[] {
	const common = {
		title: session.title ?? "",
		createdAt: session.createdAt,
		updatedAt: session.updatedAt,
		workspaceKind:
			session.workspaceKind ??
			(session.workspaceId && session.workspaceId !== `agent-team:${session.teamId}`
				? ("project" as const)
				: ("team-default" as const)),
		workspaceId: session.workspaceId ?? `agent-team:${session.teamId}`,
		cwd: session.cwd,
	};
	return [
		...(session.coordinationRuntime
			? [
					{
						...common,
						sessionPath: session.coordinationRuntime.sessionPath,
						owner: {
							kind: "agent-team" as const,
							teamId: session.teamId,
							teamSessionId: session.id,
							role: "coordination" as const,
						},
					},
				]
			: []),
		...Object.values(session.memberRuntime).map((runtime) => ({
			...common,
			sessionPath: runtime.sessionPath,
			owner: {
				kind: "agent-team" as const,
				teamId: session.teamId,
				teamSessionId: session.id,
				role: "member" as const,
			},
		})),
	];
}

export function registerAgentTeamSessionOwnership(
	session: TeamSessionDocument,
	catalog: ConversationOwnershipCatalogPort,
): Promise<void> {
	return catalog.register(agentTeamConversationOwnershipRecords(session));
}

/** Completes legacy ownership discovery before any product publishes an ordinary Conversation list. */
export function ensureLegacyAgentTeamOwnershipCatalog(
	source: LegacyTeamSessionSource = DEFAULT_LEGACY_TEAM_SOURCE,
	catalog: ConversationOwnershipCatalogPort = conversationOwnershipCatalog,
): Promise<void> {
	const list = source.list;
	if (!list) return Promise.resolve();
	const usePersistentMarker = source === DEFAULT_LEGACY_TEAM_SOURCE && catalog === conversationOwnershipCatalog;
	const current = backfills.get(catalog);
	if (current) return current;
	const operation = (async () => {
		if (usePersistentMarker && (await isLegacyBackfillComplete())) return;
		const sessions = await list();
		const records = sessions.flatMap(agentTeamConversationOwnershipRecords);
		await catalog.register(records);
		if (usePersistentMarker) await markLegacyBackfillComplete(records.length);
	})();
	backfills.set(catalog, operation);
	void operation.catch(() => {
		if (backfills.get(catalog) === operation) backfills.delete(catalog);
	});
	return operation;
}
