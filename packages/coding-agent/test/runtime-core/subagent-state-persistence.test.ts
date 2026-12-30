import type {
	ConversationDocument,
	RuntimeCustomEntryInput,
	RuntimeDocumentParticipantContext,
} from "@astravia/runtime-core";
import type { SubagentStatus } from "@astravia/runtime-subagents";
import { describe, expect, it, vi } from "vitest";
import {
	CODING_AGENT_SUBAGENT_STATE_CUSTOM_TYPE,
	type CodingAgentSubagentRecoveryState,
	CodingAgentSubagentStatePersistence,
} from "../../src/composition/subagent/state-persistence.js";
import type { CodingAgentSubagentSnapshot } from "../../src/runtime-contracts/index.js";

describe("CodingAgentSubagentStatePersistence", () => {
	it("folds versioned state events across the parent document and rejects invalid payloads locally", async () => {
		const restore = vi.fn<(state: CodingAgentSubagentRecoveryState) => void>();
		const onRecoveryIssue = vi.fn();
		const runtime = new CodingAgentSubagentStatePersistence({ restore, onRecoveryIssue });
		const context = recordingContext();
		const initial: CodingAgentSubagentSnapshot = {
			...snapshot("child-1", "completed"),
			originToolCallId: "spawn-call-1",
			deliveryMode: "batch",
			batchId: "workflow-batch-2",
			todoProgress: { done: 2, total: 2 },
		};
		const document = conversationDocument([
			customEntry("state-1", {
				version: 1,
				event: "upsert",
				snapshot: initial,
			}),
			customEntry("delivery-1", {
				version: 1,
				event: "delivery_claimed",
				id: initial.id,
				generation: initial.generation,
			}),
			customEntry("invalid", {
				version: 2,
				event: "upsert",
				snapshot: initial,
			}),
		]);

		await runtime.initialize(document, context.value);

		expect(restore).toHaveBeenCalledWith({
			agents: [initial],
			delivered: [{ id: "child-1", generation: 1 }],
		});
		expect(onRecoveryIssue).toHaveBeenCalledOnce();
		expect(context.entries).toEqual([]);
		await runtime.dispose();
	});

	it("persists only changed agents, removals and new delivery claims", async () => {
		let sequence = 0;
		const initial = snapshot("child-1", "completed");
		const runtime = new CodingAgentSubagentStatePersistence({
			restore: () => {},
			createEntryId: () => `entry-${++sequence}`,
			now: () => 1,
		});
		const context = recordingContext();
		await runtime.initialize(
			conversationDocument([
				customEntry("state-1", {
					version: 1,
					event: "upsert",
					snapshot: initial,
				}),
			]),
			context.value,
		);

		runtime.recordSnapshots([initial]);
		runtime.recordSnapshots([{ ...initial, finalText: "updated" }]);
		runtime.recordDelivery({ id: "child-1", generation: 1 });
		runtime.recordDelivery({ id: "child-1", generation: 1 });
		runtime.recordSnapshots([]);
		await runtime.flush();

		expect(context.entries.map(({ data }) => data)).toEqual([
			{
				version: 1,
				event: "upsert",
				snapshot: { ...initial, finalText: "updated" },
			},
			{
				version: 1,
				event: "delivery_claimed",
				id: "child-1",
				generation: 1,
			},
			{
				version: 1,
				event: "remove",
				id: "child-1",
			},
		]);
		await runtime.dispose();
	});

	it("does not rewrite equivalent snapshots whose object keys were reordered by schema parsing", async () => {
		const initial = snapshot("child-1", "completed");
		const runtime = new CodingAgentSubagentStatePersistence({
			restore: () => {},
			createEntryId: () => "should-not-be-used",
			now: () => 1,
		});
		const context = recordingContext();
		const persisted = {
			id: initial.id,
			taskName: initial.taskName,
			path: initial.path,
			agentType: initial.agentType,
			status: initial.status,
			task: initial.task,
			parentSessionId: initial.parentSessionId,
			sessionFile: initial.sessionFile,
			startedAt: initial.startedAt,
			endedAt: initial.endedAt,
			finalText: initial.finalText,
			usage: {
				input: initial.usage.input,
				output: initial.usage.output,
				cacheRead: initial.usage.cacheRead,
				cacheWrite: initial.usage.cacheWrite,
				costTotal: initial.usage.costTotal,
			},
			generation: initial.generation,
		};
		await runtime.initialize(
			conversationDocument([customEntry("state-1", { version: 1, event: "upsert", snapshot: persisted })]),
			context.value,
		);

		runtime.recordSnapshots([initial]);
		await runtime.flush();
		await runtime.onDocumentChanged(
			conversationDocument([
				customEntry("state-1", { version: 1, event: "upsert", snapshot: persisted }),
				customEntry("other-1", { version: 1, event: "upsert", snapshot: initial }),
			]),
		);

		expect(context.entries).toEqual([]);
		await runtime.dispose();
	});

	it("reasserts session-level state after an external document rewrite removes its entries", async () => {
		let sequence = 0;
		const initial = snapshot("child-1", "completed");
		const runtime = new CodingAgentSubagentStatePersistence({
			restore: () => {},
			createEntryId: () => `repair-${++sequence}`,
			now: () => 1,
		});
		const context = recordingContext();
		await runtime.initialize(
			conversationDocument([
				customEntry("state-1", {
					version: 1,
					event: "upsert",
					snapshot: initial,
				}),
				customEntry("delivery-1", {
					version: 1,
					event: "delivery_claimed",
					id: initial.id,
					generation: initial.generation,
				}),
			]),
			context.value,
		);

		await runtime.onDocumentChanged(conversationDocument([]));

		expect(context.entries.map(({ data }) => data)).toEqual([
			{
				version: 1,
				event: "upsert",
				snapshot: initial,
			},
			{
				version: 1,
				event: "delivery_claimed",
				id: initial.id,
				generation: initial.generation,
			},
		]);
		await runtime.dispose();
	});
});

function recordingContext(): {
	readonly entries: RuntimeCustomEntryInput[];
	readonly value: RuntimeDocumentParticipantContext;
} {
	const entries: RuntimeCustomEntryInput[] = [];
	return {
		entries,
		value: {
			async appendCustomEntry(entry) {
				entries.push(entry);
			},
		},
	};
}

function conversationDocument(entries: ConversationDocument["entries"]): ConversationDocument {
	return {
		identity: { sessionId: "root-session", createdAt: 1 },
		journalVersion: 0,
		revision: entries.length,
		entries,
		activeLeafId: null,
	};
}

function customEntry(id: string, data: unknown): ConversationDocument["entries"][number] {
	return {
		type: "custom",
		id,
		parentId: null,
		timestamp: "2026-07-29T00:00:00.000Z",
		customType: CODING_AGENT_SUBAGENT_STATE_CUSTOM_TYPE,
		data,
	};
}

function snapshot(id: string, status: SubagentStatus): CodingAgentSubagentSnapshot {
	return {
		id,
		taskName: "inspect_repo",
		path: "/root/inspect_repo",
		agentType: "explorer",
		status,
		task: "Inspect repository",
		parentSessionId: "root-session",
		sessionFile: `C:\\sessions\\.subagents\\root-session\\${id}.conversation.jsonl`,
		startedAt: 1,
		endedAt: 2,
		finalText: "done",
		usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, costTotal: 0 },
		generation: 1,
	};
}
