import type {
	PluginConversationTurn,
	PluginConversationTurnAction,
	PluginConversationTurnArtifact,
	PluginConversationTurnPhase,
	PluginConversationTurnSource,
	PluginConversationTurnStatus,
} from "@astravia-org/plugin-sdk";

/** Custom session entry / history marker type carrying a persisted plugin conversation turn. */
export const PLUGIN_TURN_CUSTOM_TYPE = "astravia.plugin-turn.v1";

const SOURCES: ReadonlySet<string> = new Set(["voice", "text", "suggestion"]);
const STATUSES: ReadonlySet<string> = new Set(["running", "done", "partial", "failed", "cancelled"]);
const PHASES: ReadonlySet<string> = new Set(["observing", "planning", "acting", "summarizing"]);
const ACTION_STATUSES: ReadonlySet<string> = new Set(["pending", "running", "done", "confirm", "failed", "skipped"]);
const ARTIFACT_KINDS: ReadonlySet<string> = new Set(["markdown", "file", "agentSession", "other"]);

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseActions(value: unknown): PluginConversationTurnAction[] | null {
	if (!Array.isArray(value)) return null;
	const actions: PluginConversationTurnAction[] = [];
	for (const item of value.slice(0, 200)) {
		if (!isRecord(item) || typeof item.text !== "string" || !item.text.trim()) return null;
		const status = typeof item.status === "string" && ACTION_STATUSES.has(item.status) ? item.status : "pending";
		actions.push({
			...(typeof item.id === "string" && item.id ? { id: item.id } : {}),
			text: item.text,
			status: status as PluginConversationTurnAction["status"],
			...(typeof item.kind === "string" && item.kind ? { kind: item.kind } : {}),
			...(typeof item.note === "string" && item.note ? { note: item.note } : {}),
		});
	}
	return actions;
}

function parseArtifacts(value: unknown): PluginConversationTurnArtifact[] | undefined {
	if (!Array.isArray(value)) return undefined;
	const artifacts: PluginConversationTurnArtifact[] = [];
	for (const item of value.slice(0, 50)) {
		if (!isRecord(item)) continue;
		const kind = typeof item.kind === "string" && ARTIFACT_KINDS.has(item.kind) ? item.kind : "other";
		const name = typeof item.name === "string" && item.name.trim() ? item.name : undefined;
		const path = typeof item.path === "string" && item.path.trim() ? item.path : undefined;
		if (!name && !path) continue;
		artifacts.push({
			kind: kind as PluginConversationTurnArtifact["kind"],
			...(name ? { name } : {}),
			...(path ? { path } : {}),
		});
	}
	return artifacts.length > 0 ? artifacts : undefined;
}

/** Validate and narrow an untrusted persisted or bridged plugin turn. */
export function asPluginConversationTurn(value: unknown): PluginConversationTurn | null {
	if (!isRecord(value)) return null;
	if (typeof value.id !== "string" || !value.id.trim()) return null;
	if (typeof value.pluginId !== "string" || !value.pluginId.trim()) return null;
	if (typeof value.source !== "string" || !SOURCES.has(value.source)) return null;
	if (typeof value.status !== "string" || !STATUSES.has(value.status)) return null;
	if (typeof value.goal !== "string" || !value.goal.trim()) return null;
	if (typeof value.reply !== "string") return null;
	if (typeof value.startedAt !== "number" || !Number.isFinite(value.startedAt)) return null;
	const actions = parseActions(value.actions ?? []);
	if (!actions) return null;
	const phase =
		typeof value.phase === "string" && PHASES.has(value.phase)
			? (value.phase as PluginConversationTurnPhase)
			: undefined;
	const artifacts = parseArtifacts(value.artifacts);
	const recordRef =
		isRecord(value.recordRef) &&
		typeof value.recordRef.recordType === "string" &&
		value.recordRef.recordType.trim() &&
		typeof value.recordRef.recordId === "string" &&
		value.recordRef.recordId.trim()
			? {
					recordType: value.recordRef.recordType.trim(),
					recordId: value.recordRef.recordId.trim(),
					...(typeof value.recordRef.title === "string" && value.recordRef.title.trim()
						? { title: value.recordRef.title.trim() }
						: {}),
				}
			: undefined;
	return {
		id: value.id,
		pluginId: value.pluginId,
		source: value.source as PluginConversationTurnSource,
		goal: value.goal,
		...(phase ? { phase } : {}),
		actions,
		reply: value.reply,
		status: value.status as PluginConversationTurnStatus,
		startedAt: value.startedAt,
		...(typeof value.endedAt === "number" && Number.isFinite(value.endedAt) ? { endedAt: value.endedAt } : {}),
		...(artifacts ? { artifacts } : {}),
		...(recordRef ? { recordRef } : {}),
		...(typeof value.error === "string" && value.error ? { error: value.error } : {}),
	};
}

export function pluginTurnFeedItemId(turn: Pick<PluginConversationTurn, "id">): string {
	return `plugin-turn:${turn.id}`;
}
