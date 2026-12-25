import { autoLayoutStoryNodes } from "./engine";
import {
	INTERACTIVE_SCHEMA_VERSION,
	type InteractiveStoryDocument,
	type InteractiveStorySourceKind,
	type StoryAspectRatio,
	type StoryChoice,
	type StoryEndingKind,
	type StoryEndingMeta,
	type StoryMediaSnapshot,
	type StoryNode,
	type StoryNodeRole,
	type StoryVariableDef,
} from "./types";

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNodeRole(value: unknown): value is StoryNodeRole {
	return value === "main" || value === "branch" || value === "converge" || value === "ending";
}

function isEndingKind(value: unknown): value is StoryEndingKind {
	return (
		value === "good" || value === "bad" || value === "true" || value === "hidden" || value === "neutral"
	);
}

function asString(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}

function asNullableTarget(value: unknown): string | null | undefined {
	if (value === null) return null;
	return typeof value === "string" ? value : undefined;
}

function migrateChoice(raw: unknown, fallbackIndex: number): StoryChoice | undefined {
	if (!isRecord(raw)) return undefined;
	const id = asString(raw.id) ?? `choice-${fallbackIndex + 1}`;
	const label = asString(raw.label) ?? id;
	return {
		id,
		label,
		targetNodeId: asNullableTarget(raw.targetNodeId) ?? null,
		...(isRecord(raw.condition) ? { condition: raw.condition as unknown as StoryChoice["condition"] } : {}),
		...(Array.isArray(raw.effects) ? { effects: raw.effects as unknown as StoryChoice["effects"] } : {}),
		...(typeof raw.lockedHint === "string" ? { lockedHint: raw.lockedHint } : {}),
	};
}

function migrateMedia(raw: unknown): StoryMediaSnapshot {
	if (isRecord(raw)) {
		const url = asString(raw.url);
		if (url && url.length > 0) {
			const kind =
				raw.kind === "image" || raw.kind === "video" || raw.kind === "storyboard"
					? raw.kind
					: "storyboard";
			return {
				kind,
				url,
				posterUrl: url,
				durationMs: typeof raw.durationMs === "number" ? raw.durationMs : 5000,
				placeholderConfirmed: true,
			};
		}
	}
	return { kind: "placeholder", durationMs: 8000 };
}

function migrateEnding(raw: unknown): StoryEndingMeta | undefined {
	if (!isRecord(raw)) return undefined;
	const id = asString(raw.id);
	const title = asString(raw.title);
	if (!id || !title) return undefined;
	return { id, title, kind: isEndingKind(raw.kind) ? raw.kind : "neutral" };
}

function migrateNode(raw: unknown, index: number): StoryNode | undefined {
	if (!isRecord(raw)) return undefined;
	const id = asString(raw.id);
	const title = asString(raw.title);
	if (!id || !title) return undefined;
	const role = isNodeRole(raw.role) ? raw.role : "main";
	const choices = Array.isArray(raw.choices)
		? raw.choices
				.map((choice, choiceIndex) => migrateChoice(choice, choiceIndex))
				.filter((choice): choice is StoryChoice => Boolean(choice))
		: [];
	const nextNodeId = asNullableTarget(raw.nextNodeId);
	const ending = migrateEnding(raw.ending);
	const speaker = asString(raw.speaker);
	const dialogue = asString(raw.dialogue);
	const summary = asString(raw.summary);
	return {
		id,
		code: String(index + 1).padStart(2, "0"),
		title,
		role,
		...(summary !== undefined ? { summary } : {}),
		...(speaker !== undefined ? { speaker } : {}),
		...(dialogue !== undefined ? { dialogue } : {}),
		position: { x: 0, y: 0 },
		media: migrateMedia(raw.media),
		...(nextNodeId !== undefined ? { nextNodeId } : {}),
		choices,
		events: [],
		...(ending ? { ending } : {}),
	};
}

function migrateVariable(raw: unknown, index: number): StoryVariableDef | undefined {
	if (!isRecord(raw)) return undefined;
	const id = asString(raw.id) ?? `var-${index + 1}`;
	const name = asString(raw.name) ?? id;
	const type = raw.type === "boolean" ? "boolean" : "number";
	const initialValue =
		type === "boolean"
			? Boolean(raw.initialValue)
			: typeof raw.initialValue === "number"
				? raw.initialValue
				: 0;
	return {
		id,
		name,
		type,
		initialValue,
		...(typeof raw.min === "number" ? { min: raw.min } : {}),
		...(typeof raw.max === "number" ? { max: raw.max } : {}),
		showInHud: typeof raw.showInHud === "boolean" ? raw.showInHud : false,
	};
}

/**
 * Returns undefined when the input cannot be converted safely so callers can skip that entry.
 */
export function migrateLegacyStory(
	raw: unknown,
	projectName?: string,
): InteractiveStoryDocument | undefined {
	if (!isRecord(raw)) return undefined;
	const id = asString(raw.id);
	const title = asString(raw.title);
	const startNodeId = asString(raw.startNodeId);
	const createdAt = asString(raw.createdAt);
	const updatedAt = asString(raw.updatedAt);
	const aspectRatio: StoryAspectRatio = raw.aspectRatio === "9:16" ? "9:16" : "16:9";
	if (!id || !title || !startNodeId || !createdAt || !updatedAt) return undefined;
	if (!Array.isArray(raw.nodes) || raw.nodes.length === 0) return undefined;
	const nodes = raw.nodes
		.map((node, index) => migrateNode(node, index))
		.filter((node): node is StoryNode => Boolean(node));
	if (nodes.length !== raw.nodes.length) return undefined;
	const variables = Array.isArray(raw.variables)
		? raw.variables
				.map((variable, index) => migrateVariable(variable, index))
				.filter((variable): variable is StoryVariableDef => Boolean(variable))
		: [];
	const description = asString(raw.description);
	const sourceKind: InteractiveStorySourceKind = "import";
	return {
		schemaVersion: INTERACTIVE_SCHEMA_VERSION,
		storyVersion: 1,
		id,
		projectId: "local",
		...(projectName ? { projectName } : {}),
		...(description !== undefined ? { description } : {}),
		title,
		aspectRatio,
		startNodeId,
		variables,
		nodes: autoLayoutStoryNodes(nodes, startNodeId),
		sourceKind,
		createdAt,
		updatedAt,
	};
}

export function isNewInteractiveStoryDocument(raw: unknown): raw is InteractiveStoryDocument {
	if (!isRecord(raw)) return false;
	if (raw.schemaVersion !== INTERACTIVE_SCHEMA_VERSION) return false;
	if (typeof raw.storyVersion !== "number") return false;
	if (typeof raw.id !== "string" || typeof raw.title !== "string") return false;
	if (typeof raw.projectId !== "string" || typeof raw.startNodeId !== "string") return false;
	if (raw.aspectRatio !== "16:9" && raw.aspectRatio !== "9:16") return false;
	if (typeof raw.createdAt !== "string" || typeof raw.updatedAt !== "string") return false;
	if (!Array.isArray(raw.nodes) || !Array.isArray(raw.variables)) return false;
	return raw.nodes.every(
		(node) =>
			isRecord(node) &&
			typeof node.id === "string" &&
			typeof node.title === "string" &&
			isNodeRole(node.role) &&
			typeof node.code === "string" &&
			isRecord(node.position) &&
			isRecord(node.media) &&
			Array.isArray(node.choices) &&
			Array.isArray(node.events),
	);
}
