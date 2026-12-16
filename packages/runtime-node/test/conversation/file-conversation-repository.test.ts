import { appendFile, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
	ConversationSnapshot,
	MessageAppendedEvent,
	StoredConversation,
	StoredSessionEvent,
	TurnCompletedEvent,
	TurnStartedEvent,
} from "@astravia/runtime-core/kernel";
import { afterEach, describe, expect, it } from "vitest";
import { CONVERSATION_STORAGE_ERROR_CODES, FileConversationRepository } from "../../src/conversation/index.js";

const temporaryRoots: string[] = [];

afterEach(async () => {
	await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { force: true, recursive: true })));
});

async function createRepository(): Promise<{
	readonly repository: FileConversationRepository;
	readonly rootDir: string;
}> {
	const rootDir = await mkdtemp(join(tmpdir(), "astravia-conversation-"));
	temporaryRoots.push(rootDir);
	return {
		repository: new FileConversationRepository({ rootDir }),
		rootDir,
	};
}

function started(sessionId: string, turnId: string): TurnStartedEvent {
	return {
		type: "turn.started",
		sessionId,
		turnId,
		snapshotId: "snapshot-1",
		timestamp: 1,
	};
}

function message(sessionId: string, turnId: string, text: string): MessageAppendedEvent {
	return {
		type: "message.appended",
		sessionId,
		turnId,
		message: {
			role: "user",
			content: text,
			timestamp: 2,
		},
		timestamp: 2,
	};
}

function assistant(
	sessionId: string,
	turnId: string,
	text: string,
	timestamp = 3,
): MessageAppendedEvent & {
	message: Extract<MessageAppendedEvent["message"], { role: "assistant" }>;
} {
	return {
		type: "message.appended",
		sessionId,
		turnId,
		message: {
			role: "assistant",
			content: [{ type: "text", text }],
			api: "openai-responses",
			provider: "openai",
			model: "test-model",
			usage: {
				input: 1,
				output: 1,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 2,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			},
			stopReason: "stop",
			timestamp,
		},
		timestamp,
	};
}

function completed(sessionId: string, turnId: string): TurnCompletedEvent {
	return {
		type: "turn.completed",
		sessionId,
		turnId,
		stopReason: "stop",
		timestamp: 3,
	};
}

describe("FileConversationRepository", () => {
	it("creates, appends and reloads a versioned conversation", async () => {
		const { repository, rootDir } = await createRepository();
		await repository.create({
			sessionId: "session/with unsafe path",
			createdAt: 100,
		});
		const events: StoredSessionEvent[] = [
			started("session/with unsafe path", "turn-1"),
			message("session/with unsafe path", "turn-1", "hello"),
			completed("session/with unsafe path", "turn-1"),
		];

		const append = await repository.append("session/with unsafe path", 0, events);
		const conversation = await repository.load("session/with unsafe path");

		expect(append.version).toBe(3);
		expect(conversation).toMatchObject({
			sessionId: "session/with unsafe path",
			createdAt: 100,
			version: 3,
		});
		expect(conversation.messages).toHaveLength(1);
		expect(conversation.events.map(({ type }) => type)).toEqual([
			"turn.started",
			"message.appended",
			"turn.completed",
		]);
		const conversationFile = (await readdir(rootDir)).find((file) => file.endsWith(".conversation.jsonl"));
		expect(repository.resolveConversationPath("session/with unsafe path")).toBe(
			join(rootDir, conversationFile ?? ""),
		);
		const records = (await readFile(repository.resolveConversationPath("session/with unsafe path"), "utf8"))
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line) as unknown);
		expect(records).toMatchObject([
			{ recordType: "conversation.header", schemaVersion: 2 },
			{ recordType: "conversation.event", schemaVersion: 2, documentEntry: null },
			{
				recordType: "conversation.event",
				schemaVersion: 2,
				documentEntry: { id: "event-2", parentId: null },
			},
			{ recordType: "conversation.event", schemaVersion: 2, documentEntry: null },
		]);
		const document = await repository.readDocument("session/with unsafe path");
		expect(document).toMatchObject({
			journalVersion: 3,
			revision: 1,
			activeLeafId: "event-2",
			entries: [{ id: "event-2", parentId: null, type: "message" }],
		});
	});

	it("persists the optional Agent and workspace identity in the conversation header", async () => {
		const { repository, rootDir } = await createRepository();
		const cwd = join(rootDir, "workspace");
		await repository.create({
			sessionId: "session-with-cwd",
			createdAt: 100,
			agentId: "reviewer",
			cwd,
		});

		const firstLine = (await readFile(repository.resolveConversationPath("session-with-cwd"), "utf8")).split("\n")[0];
		expect(JSON.parse(firstLine ?? "{}")).toMatchObject({
			recordType: "conversation.header",
			schemaVersion: 2,
			sessionId: "session-with-cwd",
			agentId: "reviewer",
			cwd,
		});
		expect((await repository.readDocument("session-with-cwd")).identity).toMatchObject({
			agentId: "reviewer",
			cwd,
		});
	});

	it("persists message identity without changing the document entry identity", async () => {
		const { repository } = await createRepository();
		await repository.create({ sessionId: "identity-session", createdAt: 100 });
		await repository.append("identity-session", 0, [
			started("identity-session", "turn-1"),
			{ ...message("identity-session", "turn-1", "hello"), messageId: "user-123" },
		]);

		const document = await repository.readDocument("identity-session");
		expect(document.activeLeafId).toBe("event-2");
		expect(document.entries[0]).toMatchObject({
			id: "event-2",
			turnId: "turn-1",
			messageId: "user-123",
		});
	});

	it("reads existing v1 records without rewriting them", async () => {
		const { repository } = await createRepository();
		const sessionId = "legacy-native-v1";
		await repository.create({ sessionId, createdAt: 100 });
		await writeFile(
			repository.resolveConversationPath(sessionId),
			`${JSON.stringify({
				recordType: "conversation.header",
				schemaVersion: 1,
				sessionId,
				createdAt: 100,
			})}\n${JSON.stringify({
				recordType: "conversation.event",
				schemaVersion: 1,
				sequence: 1,
				event: message(sessionId, "turn-1", "v1 message"),
			})}\n`,
			"utf8",
		);

		expect((await repository.load(sessionId)).messages).toHaveLength(1);
		expect(await repository.readDocument(sessionId)).toMatchObject({
			revision: 1,
			activeLeafId: "event-1",
			entries: [{ id: "event-1", message: { content: "v1 message" } }],
		});
		await repository.append(sessionId, 1, [completed(sessionId, "turn-1")]);
		const stored = await readFile(repository.resolveConversationPath(sessionId), "utf8");
		expect(stored).not.toContain('"schemaVersion":2');
	});

	it("persists data across repository instances", async () => {
		const { repository, rootDir } = await createRepository();
		await repository.create({
			sessionId: "session-1",
			createdAt: 100,
		});
		await repository.append("session-1", 0, [
			started("session-1", "turn-1"),
			message("session-1", "turn-1", "persisted"),
		]);
		await repository.close();

		const reopened = new FileConversationRepository({ rootDir });
		const conversation = await reopened.load("session-1");

		expect(conversation.version).toBe(2);
		expect(conversation.messages[0]).toMatchObject({
			role: "user",
			content: "persisted",
		});
		await reopened.close();
	});

	it("persists structured provider failures across repository instances", async () => {
		const { repository, rootDir } = await createRepository();
		const sessionId = "provider-failure-session";
		const turnId = "turn-provider-failure";
		const messageFailure = {
			code: "AI_BILLING_REQUIRED" as const,
			message: "401 余额不足",
			retryable: false,
			statusCode: 401,
			provider: "opencode-go",
			modelId: "deepseek-v4-flash",
			requestId: "request-1",
			providerCode: "insufficient_balance",
			phase: "response" as const,
			responseHeaders: { "x-request-id": "request-1" },
			responseBodyPreview: '{"error":"insufficient balance"}',
		};
		const runtimeFailure = {
			code: messageFailure.code,
			message: messageFailure.message,
			retryable: false,
			origin: "provider" as const,
			details: {
				statusCode: messageFailure.statusCode,
				provider: messageFailure.provider,
				modelId: messageFailure.modelId,
				requestId: messageFailure.requestId,
				providerCode: messageFailure.providerCode,
				phase: messageFailure.phase,
				responseHeaders: messageFailure.responseHeaders,
				responseBodyPreview: messageFailure.responseBodyPreview,
			},
		};
		await repository.create({ sessionId, createdAt: 100 });
		await repository.append(sessionId, 0, [
			started(sessionId, turnId),
			message(sessionId, turnId, "hello"),
			{
				type: "message.appended",
				sessionId,
				turnId,
				message: {
					...assistant(sessionId, turnId, "").message,
					content: [],
					stopReason: "error",
					errorMessage: messageFailure.message,
					failure: messageFailure,
				},
				failure: runtimeFailure,
				timestamp: 3,
			},
			{
				type: "turn.failed",
				sessionId,
				turnId,
				error: runtimeFailure,
				timestamp: 4,
			},
		]);
		await repository.close();

		const reopened = new FileConversationRepository({ rootDir });
		const conversation = await reopened.load(sessionId);

		expect(conversation.version).toBe(4);
		expect(conversation.messages.at(-1)).toMatchObject({
			role: "assistant",
			stopReason: "error",
			failure: messageFailure,
		});
		expect(conversation.events.at(-2)).toMatchObject({
			type: "message.appended",
			failure: runtimeFailure,
		});
		expect(conversation.events.at(-1)).toMatchObject({
			type: "turn.failed",
			error: runtimeFailure,
		});
		await reopened.close();
	});

	it("allows only one concurrent writer for the same expected version", async () => {
		const { repository } = await createRepository();
		await repository.create({
			sessionId: "session-1",
			createdAt: 100,
		});

		const results = await Promise.allSettled([
			repository.append("session-1", 0, [started("session-1", "turn-1")]),
			repository.append("session-1", 0, [started("session-1", "turn-2")]),
		]);

		expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
		const rejected = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
		expect(rejected?.reason).toMatchObject({
			code: CONVERSATION_STORAGE_ERROR_CODES.VERSION_CONFLICT,
		});
		expect((await repository.load("session-1")).version).toBe(1);
	});

	it("persists branch mutations independently from the event journal", async () => {
		const { repository, rootDir } = await createRepository();
		const sessionId = "branching-session";
		await repository.create({ sessionId, createdAt: 100 });
		await repository.append(sessionId, 0, [
			started(sessionId, "turn-1"),
			message(sessionId, "turn-1", "root"),
			assistant(sessionId, "turn-1", "root answer"),
			completed(sessionId, "turn-1"),
		]);
		await repository.append(sessionId, 4, [
			started(sessionId, "turn-2"),
			message(sessionId, "turn-2", "old branch"),
			assistant(sessionId, "turn-2", "old answer"),
			completed(sessionId, "turn-2"),
		]);

		await repository.execute(sessionId, 4, { type: "active_leaf.set", entryId: "event-3" });
		await repository.append(sessionId, 8, [
			started(sessionId, "turn-3"),
			message(sessionId, "turn-3", "new branch"),
			assistant(sessionId, "turn-3", "new answer"),
			completed(sessionId, "turn-3"),
		]);
		const selected = await repository.execute(sessionId, 7, {
			type: "branch.select",
			entryId: "event-6",
		});

		expect(selected).toMatchObject({ changed: true, leafId: "event-7" });
		expect(await repository.readDocument(sessionId)).toMatchObject({
			journalVersion: 12,
			revision: 8,
			activeLeafId: "event-7",
		});
		expect((await repository.load(sessionId)).messages.map(messageText)).toEqual([
			"root",
			"root answer",
			"old branch",
			"old answer",
		]);

		const reopened = new FileConversationRepository({ rootDir });
		expect((await reopened.load(sessionId)).messages.map(messageText)).toEqual([
			"root",
			"root answer",
			"old branch",
			"old answer",
		]);
		await reopened.close();
	});

	it("serializes document commands across repository instances", async () => {
		const { repository, rootDir } = await createRepository();
		const sessionId = "document-concurrency";
		await repository.create({ sessionId, createdAt: 100 });
		await repository.append(sessionId, 0, [message(sessionId, "turn-1", "hello")]);
		const secondRepository = new FileConversationRepository({ rootDir });

		const results = await Promise.allSettled([
			repository.execute(sessionId, 1, { type: "session.name.set", name: "first" }),
			secondRepository.execute(sessionId, 1, { type: "session.name.set", name: "second" }),
		]);

		expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
		const rejected = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
		expect(rejected?.reason).toMatchObject({
			code: CONVERSATION_STORAGE_ERROR_CODES.DOCUMENT_VERSION_CONFLICT,
		});
		expect((await repository.readDocument(sessionId)).revision).toBe(2);
		await secondRepository.close();
	});

	it("forks one user turn into an independently recoverable v2 conversation", async () => {
		const { repository } = await createRepository();
		const sessionId = "fork-source";
		await repository.create({ sessionId, createdAt: 100, agentId: "reviewer" });
		await repository.append(sessionId, 0, [
			started(sessionId, "turn-1"),
			message(sessionId, "turn-1", "fork me"),
			assistant(sessionId, "turn-1", "forked answer"),
			completed(sessionId, "turn-1"),
		]);

		const fork = await repository.fork(sessionId, "event-2");
		const forkedConversation = await repository.load(fork.sessionId);
		const forkedDocument = await repository.readDocument(fork.sessionId);

		expect(fork).toMatchObject({ text: "fork me" });
		expect(fork.path).toBe(repository.resolveConversationPath(fork.sessionId));
		expect(forkedConversation.messages.map(messageText)).toEqual(["fork me", "forked answer"]);
		expect(forkedDocument.identity).toMatchObject({
			agentId: "reviewer",
			parentSessionPath: repository.resolveConversationPath(sessionId),
			parentEntryId: "event-2",
		});
		expect(forkedDocument).toMatchObject({ journalVersion: 4, revision: 2, activeLeafId: "event-3" });
	});

	it("forks a branch containing shifted turn.failed entries without losing parents or colliding IDs", async () => {
		const { repository } = await createRepository();
		const sessionId = "fork-with-turn-failed";
		await repository.create({ sessionId, createdAt: 100 });
		// Abandoned branch (seq 1..3) so later kept turns shift sequence numbers.
		await repository.append(sessionId, 0, [
			started(sessionId, "turn-abandoned"),
			message(sessionId, "turn-abandoned", "abandoned"),
			completed(sessionId, "turn-abandoned"),
		]);
		await repository.execute(sessionId, 1, { type: "active_leaf.set", entryId: null });
		// Replacement turn 1: seq 4 (turn.started), seq 5 (event-5 user), seq 6 (completed)
		await repository.append(sessionId, 3, [
			started(sessionId, "turn-1"),
			message(sessionId, "turn-1", "kept turn 1"),
			completed(sessionId, "turn-1"),
		]);
		// Retry-only turn 2 with NO message.appended: seq 7 (turn.started), seq 8 (implicit turn.failed -> event-8)
		// When seq 1..3 are skipped, seq 8 would shift to seq 5 and collide with event-5 if replayed as an event!
		await repository.append(sessionId, 6, [
			started(sessionId, "turn-2"),
			{
				type: "turn.failed",
				sessionId,
				turnId: "turn-2",
				error: { code: "model_error", message: "boom", retryable: true, origin: "provider" },
				timestamp: 10,
			},
		]);
		// Turn 3 after turn.failed (parentId = event-8): seq 9..12
		await repository.append(sessionId, 8, [
			started(sessionId, "turn-3"),
			message(sessionId, "turn-3", "after failure"),
			assistant(sessionId, "turn-3", "recovered"),
			completed(sessionId, "turn-3"),
		]);

		const fork = await repository.fork(sessionId, "event-10");
		const forkedConversation = await repository.load(fork.sessionId);
		const forkedDocument = await repository.readDocument(fork.sessionId);

		expect(fork.text).toBe("after failure");
		expect(forkedConversation.messages.map(messageText)).toEqual(["kept turn 1", "after failure", "recovered"]);
		expect(
			forkedDocument.entries.some((entry) => entry.type === "custom" && entry.customType === "turn_failed"),
		).toBe(true);
		expect(forkedDocument.activeLeafId).toBe(forkedDocument.entries.at(-1)?.id);

		// Appending subsequent turns (including implicit turn.failed) must not collide
		// with seeded or replayed event-* IDs whose original sequence exceeded the fork's journalVersion.
		const nextStartVersion = forkedConversation.version;
		const appendResult = await repository.append(fork.sessionId, nextStartVersion, [
			started(fork.sessionId, "turn-follow-up"),
			message(fork.sessionId, "turn-follow-up", "follow up after fork"),
			assistant(fork.sessionId, "turn-follow-up", "follow up answer"),
			completed(fork.sessionId, "turn-follow-up"),
		]);
		await repository.append(fork.sessionId, appendResult.version, [
			started(fork.sessionId, "turn-follow-up-fail"),
			{
				type: "turn.failed",
				sessionId: fork.sessionId,
				turnId: "turn-follow-up-fail",
				error: { code: "model_error", message: "transient", retryable: true, origin: "provider" },
				timestamp: 30,
			},
		]);
		const updatedConversation = await repository.load(fork.sessionId);
		expect(updatedConversation.messages.map(messageText)).toEqual([
			"kept turn 1",
			"after failure",
			"recovered",
			"follow up after fork",
			"follow up answer",
		]);
	});

	it("forks a branch containing branch_summary.append and message.append document operations", async () => {
		const { repository } = await createRepository();
		const sessionId = "fork-with-doc-ops";
		await repository.create({ sessionId, createdAt: 100 });
		await repository.append(sessionId, 0, [
			started(sessionId, "turn-1"),
			message(sessionId, "turn-1", "first"),
			assistant(sessionId, "turn-1", "first answer"),
			completed(sessionId, "turn-1"),
		]);
		const doc1 = await repository.readDocument(sessionId);
		const summaryResult = await repository.execute(sessionId, doc1.revision, {
			type: "branch_summary.append",
			entryId: "bs-1",
			parentId: "event-3",
			summary: "branch summary",
			timestamp: new Date(20).toISOString(),
		});
		await repository.execute(sessionId, summaryResult.document.revision, {
			type: "message.append",
			record: {
				kind: "user",
				id: "msg-appended-1",
				turnId: "turn-doc-op",
				author: { kind: "user", id: "u1" },
				message: { role: "user", content: "appended user", timestamp: 21 },
				timestamp: 21,
			},
		});

		const fork = await repository.fork(sessionId, "msg-appended-1");
		const forkedConversation = await repository.load(fork.sessionId);
		const forkedDocument = await repository.readDocument(fork.sessionId);

		expect(fork.text).toBe("appended user");
		expect(forkedDocument.entries.map((entry) => entry.id)).toEqual(["event-2", "event-3", "bs-1", "msg-appended-1"]);
		expect(forkedConversation.messages.map(messageText)).toEqual(["first", "first answer", "appended user"]);
	});

	it("does not leak next turn's leading context.appended into a forked earlier turn", async () => {
		const { repository } = await createRepository();
		const sessionId = "fork-no-context-leak";
		await repository.create({ sessionId, createdAt: 100 });
		await repository.append(sessionId, 0, [
			started(sessionId, "turn-1"),
			message(sessionId, "turn-1", "turn 1"),
			assistant(sessionId, "turn-1", "answer 1"),
			completed(sessionId, "turn-1"),
		]);
		await repository.append(sessionId, 4, [
			started(sessionId, "turn-2"),
			{
				type: "context.appended",
				sessionId,
				turnId: "turn-2",
				record: {
					type: "prompt_attachment_context",
					content: "attachment for turn 2",
					display: false,
					modelVisible: true,
				},
				timestamp: 5,
			},
			message(sessionId, "turn-2", "turn 2"),
			assistant(sessionId, "turn-2", "answer 2"),
			completed(sessionId, "turn-2"),
		]);

		const fork = await repository.fork(sessionId, "event-2");
		const forkedDocument = await repository.readDocument(fork.sessionId);
		const forkedConversation = await repository.load(fork.sessionId);

		expect(forkedDocument.entries.map((entry) => entry.id)).toEqual(["event-2", "event-3"]);
		expect(forkedConversation.events.some((event) => event.turnId === "turn-2")).toBe(false);
	});

	it("rejects document mutations for a v1 conversation", async () => {
		const { repository } = await createRepository();
		const sessionId = "read-only-v1";
		await repository.create({ sessionId, createdAt: 100 });
		await writeFile(
			repository.resolveConversationPath(sessionId),
			`${JSON.stringify({
				recordType: "conversation.header",
				schemaVersion: 1,
				sessionId,
				createdAt: 100,
			})}\n`,
			"utf8",
		);

		await expect(
			repository.execute(sessionId, 0, { type: "session.name.set", name: "blocked" }),
		).rejects.toMatchObject({ code: CONVERSATION_STORAGE_ERROR_CODES.READ_ONLY });
	});

	it("rejects an invalid document command at the TypeBox write boundary", async () => {
		const { repository } = await createRepository();
		await repository.create({ sessionId: "session-1", createdAt: 100 });
		const invalidCommand = { type: "active_leaf.set", entryId: 42 } as unknown as Parameters<
			FileConversationRepository["execute"]
		>[2];

		await expect(repository.execute("session-1", 0, invalidCommand)).rejects.toMatchObject({
			code: CONVERSATION_STORAGE_ERROR_CODES.INVALID_COMMAND,
		});
		await expect(
			repository.execute("session-1", null, { type: "active_leaf.set", entryId: null }),
		).rejects.toMatchObject({ code: CONVERSATION_STORAGE_ERROR_CODES.INVALID_COMMAND });
		expect(await repository.readDocument("session-1")).toMatchObject({ revision: 0, activeLeafId: null });
	});

	it("rejects events belonging to another session without changing the version", async () => {
		const { repository } = await createRepository();
		await repository.create({
			sessionId: "session-1",
			createdAt: 100,
		});

		await expect(repository.append("session-1", 0, [started("session-2", "turn-1")])).rejects.toMatchObject({
			code: CONVERSATION_STORAGE_ERROR_CODES.INVALID_EVENT,
		});
		expect((await repository.load("session-1")).version).toBe(0);
	});

	it("rejects structurally invalid events at the repository boundary", async () => {
		const { repository } = await createRepository();
		await repository.create({
			sessionId: "session-1",
			createdAt: 100,
		});
		const invalidEvent = {
			...message("session-1", "turn-1", "hello"),
			message: {
				role: "unexpected",
				content: "invalid",
				timestamp: 2,
			},
		} as unknown as StoredSessionEvent;

		await expect(repository.append("session-1", 0, [invalidEvent])).rejects.toMatchObject({
			code: CONVERSATION_STORAGE_ERROR_CODES.INVALID_EVENT,
			message:
				"Stored message.appended event for session-1 does not match the schema at /message: Expected union value",
		});
		expect((await repository.load("session-1")).version).toBe(0);
	});

	it("writes snapshots only at the current conversation version", async () => {
		const { repository, rootDir } = await createRepository();
		await repository.create({
			sessionId: "session-1",
			createdAt: 100,
		});
		await repository.append("session-1", 0, [started("session-1", "turn-1")]);
		const snapshot: ConversationSnapshot = {
			sessionId: "session-1",
			version: 1,
			messages: [],
			createdAt: 200,
		};

		await repository.saveSnapshot("session-1", snapshot);
		const snapshotFile = (await readdir(rootDir)).find((file) => file.endsWith(".snapshot.json"));
		expect(snapshotFile).toBeDefined();
		const stored = await readFile(join(rootDir, snapshotFile ?? ""), "utf8");
		expect(JSON.parse(stored)).toMatchObject({
			recordType: "conversation.snapshot",
			schemaVersion: 2,
			snapshot: {
				sessionId: "session-1",
				version: 1,
			},
		});

		await expect(
			repository.saveSnapshot("session-1", {
				...snapshot,
				version: 0,
			}),
		).rejects.toMatchObject({
			code: CONVERSATION_STORAGE_ERROR_CODES.VERSION_CONFLICT,
		});
	});

	it("detects an incomplete final record", async () => {
		const { repository, rootDir } = await createRepository();
		await repository.create({
			sessionId: "session-1",
			createdAt: 100,
		});
		const conversationFile = (await readdir(rootDir)).find((file) => file.endsWith(".conversation.jsonl"));
		expect(conversationFile).toBeDefined();
		await appendFile(join(rootDir, conversationFile ?? ""), '{"recordType":"conversation.event"', "utf8");

		await expect(repository.load("session-1")).rejects.toMatchObject({
			code: CONVERSATION_STORAGE_ERROR_CODES.CORRUPT,
		});
	});

	it("detects a complete JSON record with an invalid domain payload", async () => {
		const { repository, rootDir } = await createRepository();
		await repository.create({
			sessionId: "session-1",
			createdAt: 100,
		});
		const conversationFile = (await readdir(rootDir)).find((file) => file.endsWith(".conversation.jsonl"));
		expect(conversationFile).toBeDefined();
		await appendFile(
			join(rootDir, conversationFile ?? ""),
			`${JSON.stringify({
				recordType: "conversation.event",
				schemaVersion: 2,
				sequence: 1,
				documentEntry: null,
				event: {
					type: "turn.completed",
					sessionId: "session-1",
					turnId: "turn-1",
					stopReason: "invented",
					timestamp: 3,
				},
			})}\n`,
			"utf8",
		);

		await expect(repository.load("session-1")).rejects.toMatchObject({
			code: CONVERSATION_STORAGE_ERROR_CODES.CORRUPT,
		});
	});

	it("rejects a persisted document operation that fails TypeBox validation", async () => {
		const { repository } = await createRepository();
		await repository.create({ sessionId: "session-1", createdAt: 100 });
		await appendFile(
			repository.resolveConversationPath("session-1"),
			`${JSON.stringify({
				recordType: "conversation.document.operation",
				schemaVersion: 2,
				revision: 1,
				command: { type: "active_leaf.set", entryId: 42 },
			})}\n`,
			"utf8",
		);

		await expect(repository.readDocument("session-1")).rejects.toMatchObject({
			code: CONVERSATION_STORAGE_ERROR_CODES.CORRUPT,
		});
	});

	it("rejects a v2 document entry whose parent is not present", async () => {
		const { repository } = await createRepository();
		await repository.create({ sessionId: "session-1", createdAt: 100 });
		await appendFile(
			repository.resolveConversationPath("session-1"),
			`${JSON.stringify({
				recordType: "conversation.event",
				schemaVersion: 2,
				sequence: 1,
				documentEntry: {
					id: "event-1",
					parentId: "missing",
					timestamp: "2026-01-01T00:00:00.000Z",
				},
				event: message("session-1", "turn-1", "hello"),
			})}\n`,
			"utf8",
		);

		await expect(repository.load("session-1")).rejects.toMatchObject({
			code: CONVERSATION_STORAGE_ERROR_CODES.CORRUPT,
		});
	});

	it("refuses to append when the conversation file vanished mid-turn", async () => {
		const { repository } = await createRepository();
		await repository.create({ sessionId: "session-1", createdAt: 100 });
		// 让第一次读取把文件登记进解析缓存，再模拟另一个写入者把文件删掉。
		await repository.append("session-1", 0, [started("session-1", "turn-1")]);
		await rm(repository.resolveConversationPath("session-1"), { force: true });

		await expect(repository.append("session-1", 1, [message("session-1", "turn-1", "hello")])).rejects.toMatchObject({
			code: CONVERSATION_STORAGE_ERROR_CODES.NOT_FOUND,
		});
		// 关键回归点：追写失败后不能在磁盘上留下一个没有文件头的孤儿文件。
		await expect(readFile(repository.resolveConversationPath("session-1"), "utf8")).rejects.toThrow();
	});

	it("refuses to append when the conversation file was replaced underneath", async () => {
		const { repository } = await createRepository();
		await repository.create({ sessionId: "session-1", createdAt: 100 });
		await repository.append("session-1", 0, [started("session-1", "turn-1")]);
		const path = repository.resolveConversationPath("session-1");
		// 改名换入另一个文件：inode 变了，追写会把新记录接到别人的尾巴上。
		await writeFile(`${path}.next`, "", "utf8");
		await rm(path, { force: true });
		await writeFile(path, await readFile(`${path}.next`, "utf8"), "utf8");

		await expect(repository.append("session-1", 1, [message("session-1", "turn-1", "hello")])).rejects.toMatchObject({
			code: CONVERSATION_STORAGE_ERROR_CODES.CORRUPT,
		});
	});

	it("rejects operations after close", async () => {
		const { repository } = await createRepository();
		await repository.create({
			sessionId: "session-1",
			createdAt: 100,
		});
		await repository.close();

		await expect(repository.load("session-1")).rejects.toMatchObject({
			code: CONVERSATION_STORAGE_ERROR_CODES.CLOSED,
		});
	});
});

function messageText(value: StoredConversation["messages"][number]): string {
	if (typeof value.content === "string") return value.content;
	return value.content
		.filter((content) => content.type === "text")
		.map((content) => content.text)
		.join("");
}
