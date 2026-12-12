import type { UserMessage } from "@astravia/ai";
import { describe, expect, it, vi } from "vitest";
import {
	createAgentSession,
	type SessionContextRecord,
	type SessionInputRequest,
	type StoredConversation,
	type TurnPipeline,
	type TurnResult,
} from "../../src/kernel/index.js";

describe("AgentSession asynchronous continuation", () => {
	it("wakes an idle session without adding a user input", async () => {
		const fixture = createFixture();
		const session = await createAgentSession({ id: "session-idle", pipeline: fixture.pipeline });

		const context = [contextRecord("background result")];
		await session.requestContinuation(context);

		expect(fixture.continueTurn).toHaveBeenCalledOnce();
		expect(fixture.continueTurn).toHaveBeenCalledWith(
			expect.anything(),
			expect.any(AbortSignal),
			expect.anything(),
			context,
		);
		expect(fixture.runTurn).not.toHaveBeenCalled();
	});

	it("waits for an active turn and coalesces notifications into one continuation", async () => {
		const fixture = createFixture({ blockRun: true });
		const session = await createAgentSession({ id: "session-running", pipeline: fixture.pipeline });
		const activeTurn = session.send({ message: userMessage("working") });
		await vi.waitFor(() => expect(fixture.runTurn).toHaveBeenCalledOnce());

		const first = session.requestContinuation([contextRecord("first")]);
		const second = session.requestContinuation([contextRecord("second")]);
		expect(fixture.continueTurn).not.toHaveBeenCalled();

		fixture.completeRun();
		await activeTurn;
		await Promise.all([first, second]);

		expect(fixture.continueTurn).toHaveBeenCalledOnce();
		expect(fixture.continueTurn.mock.calls[0]?.[3]).toEqual([contextRecord("first"), contextRecord("second")]);
	});

	it("discards a pending continuation when the active turn is cancelled", async () => {
		const fixture = createFixture({ blockRun: true });
		const session = await createAgentSession({ id: "session-cancelled", pipeline: fixture.pipeline });
		const activeTurn = session.send({ message: userMessage("working") });
		await vi.waitFor(() => expect(fixture.runTurn).toHaveBeenCalledOnce());

		const continuation = session.requestContinuation([contextRecord("completed task")]);
		const rejected = expect(continuation).rejects.toMatchObject({ code: "turn_interrupted" });
		const stopping = session.cancel("user stopped");
		const lateContinuation = session.requestContinuation([contextRecord("late completion")]);
		const lateRejected = expect(lateContinuation).rejects.toMatchObject({ code: "turn_interrupted" });
		fixture.completeRun(abortedTurn("turn-run"));

		await activeTurn;
		await stopping;
		await Promise.all([rejected, lateRejected]);
		expect(fixture.continueTurn).not.toHaveBeenCalled();

		await session.send({ message: userMessage("follow up") });
		expect(fixture.runTurn).toHaveBeenCalledTimes(2);
	});

	it("rejects notifications after the session is closed", async () => {
		const fixture = createFixture();
		const session = await createAgentSession({ id: "session-closed", pipeline: fixture.pipeline });
		await session.close();

		await expect(session.requestContinuation()).rejects.toMatchObject({ code: "session_closed" });
	});

	it("attaches next-turn context after the next explicit user input", async () => {
		const fixture = createFixture();
		const session = await createAgentSession({ id: "session-next-turn", pipeline: fixture.pipeline });
		const context = [contextRecord("next turn")];
		session.queueNextTurnContext(context);

		await session.send({ message: userMessage("prompt") });

		expect(fixture.runTurn.mock.calls[0]?.[1]).toEqual({
			message: userMessage("prompt"),
			trailingContext: context,
		});
	});

	it("records idle context without starting a turn", async () => {
		const fixture = createFixture();
		const session = await createAgentSession({ id: "session-record", pipeline: fixture.pipeline });
		const context = [contextRecord("record only")];

		await session.recordContext(context);

		expect(fixture.recordContext).toHaveBeenCalledWith(expect.anything(), context);
		expect(fixture.runTurn).not.toHaveBeenCalled();
		expect(fixture.continueTurn).not.toHaveBeenCalled();
	});

	it("admits a requested prompt after a bounded cancellation fully releases the active turn", async () => {
		const first = deferredTurn();
		const second = deferredTurn();
		const runRequest = vi
			.fn<TurnPipeline["runRequest"]>()
			.mockImplementationOnce(() => first.promise)
			.mockImplementationOnce(() => second.promise);
		const fixture = createFixture();
		const session = await createAgentSession({
			id: "session-waiting-admission",
			pipeline: { ...fixture.pipeline, runRequest } as unknown as TurnPipeline,
		});
		const active = session.sendRequest(inputRequest("first"));
		await vi.waitFor(() => expect(runRequest).toHaveBeenCalledOnce());

		await session.cancel("bounded stop", { waitMs: 0 });
		expect(session.state).toBe("cancelling");
		const admitted = session.sendRequestWhenAvailable(inputRequest("second"));
		expect(runRequest).toHaveBeenCalledOnce();

		first.resolve(abortedTurn("turn-first"));
		await active;
		await vi.waitFor(() => expect(runRequest).toHaveBeenCalledTimes(2));
		second.resolve(completedTurn("turn-second"));
		await expect(admitted).resolves.toMatchObject({ status: "completed", turnId: "turn-second" });
	});

	it("cancels a prompt that is still waiting without aborting the active turn", async () => {
		const first = deferredTurn();
		const runRequest = vi.fn<TurnPipeline["runRequest"]>(() => first.promise);
		const fixture = createFixture();
		const session = await createAgentSession({
			id: "session-cancel-waiter",
			pipeline: { ...fixture.pipeline, runRequest } as unknown as TurnPipeline,
		});
		const active = session.sendRequest(inputRequest("first"));
		await vi.waitFor(() => expect(runRequest).toHaveBeenCalledOnce());
		const controller = new AbortController();
		const waiting = session.sendRequestWhenAvailable(inputRequest("second"), undefined, controller.signal);

		controller.abort("cancel only the waiting prompt");
		await expect(waiting).rejects.toBe("cancel only the waiting prompt");

		expect(runRequest).toHaveBeenCalledOnce();
		expect(runRequest.mock.calls[0]?.[2].aborted).toBe(false);
		first.resolve(completedTurn("turn-first"));
		await active;
	});

	it("hands buffered async context to the active turn between tool batches", async () => {
		const fixture = createFixture({ blockRun: true });
		const session = await createAgentSession({ id: "session-mid-turn", pipeline: fixture.pipeline });
		const activeTurn = session.send({ message: userMessage("working") });
		await vi.waitFor(() => expect(fixture.runTurn).toHaveBeenCalledOnce());
		const turnQueue = fixture.runTurn.mock.calls[0]?.[3];
		expect(turnQueue?.takeAsyncContext).toBeTypeOf("function");

		const delivered = session.requestContinuation([contextRecord("task finished")]);
		expect(turnQueue?.takeAsyncContext?.()).toEqual([contextRecord("task finished")]);
		// 已被当前回合取走，不再在回合结束后另起一轮。
		expect(turnQueue?.takeAsyncContext?.()).toEqual([]);
		expect(fixture.continueTurn).not.toHaveBeenCalled();

		fixture.completeRun();
		await activeTurn;
		// 等待者跟随消费这些记录的回合结束。
		await delivered;
		expect(fixture.continueTurn).not.toHaveBeenCalled();
	});

	it("leaves notifications arriving after the mid-turn take to a continuation turn", async () => {
		const fixture = createFixture({ blockRun: true });
		const session = await createAgentSession({ id: "session-mid-turn-late", pipeline: fixture.pipeline });
		const activeTurn = session.send({ message: userMessage("working") });
		await vi.waitFor(() => expect(fixture.runTurn).toHaveBeenCalledOnce());
		const turnQueue = fixture.runTurn.mock.calls[0]?.[3];

		const early = session.requestContinuation([contextRecord("early")]);
		expect(turnQueue?.takeAsyncContext?.()).toEqual([contextRecord("early")]);
		const late = session.requestContinuation([contextRecord("late")]);

		fixture.completeRun();
		await activeTurn;
		await Promise.all([early, late]);

		expect(fixture.continueTurn).toHaveBeenCalledOnce();
		expect(fixture.continueTurn.mock.calls[0]?.[3]).toEqual([contextRecord("late")]);
	});

	it("does not restart a turn when the consuming turn ends cancelled", async () => {
		const fixture = createFixture({ blockRun: true });
		const session = await createAgentSession({ id: "session-mid-turn-cancelled", pipeline: fixture.pipeline });
		const activeTurn = session.send({ message: userMessage("working") });
		await vi.waitFor(() => expect(fixture.runTurn).toHaveBeenCalledOnce());
		const turnQueue = fixture.runTurn.mock.calls[0]?.[3];

		const delivered = session.requestContinuation([contextRecord("task finished")]);
		expect(turnQueue?.takeAsyncContext?.()).toEqual([contextRecord("task finished")]);
		fixture.completeRun(abortedTurn("turn-run"));

		await activeTurn;
		await delivered;
		expect(fixture.continueTurn).not.toHaveBeenCalled();
	});
});

function createFixture(options: { readonly blockRun?: boolean } = {}) {
	let completeRun = (_result: TurnResult = completedTurn("turn-run")) => {};
	const runResult = options.blockRun
		? new Promise<TurnResult>((resolve) => {
				completeRun = (result = completedTurn("turn-run")) => resolve(result);
			})
		: Promise.resolve(completedTurn("turn-run"));
	const runTurn = vi.fn<TurnPipeline["run"]>(() => runResult);
	const continueTurn = vi.fn(
		async (
			_identity: unknown,
			_signal: AbortSignal,
			_inputQueue: unknown,
			_context: readonly SessionContextRecord[] = [],
		) => completedTurn("turn-continuation"),
	);
	const recordContext = vi.fn(async () => {});
	const pipeline = {
		createSession: vi.fn(async (): Promise<StoredConversation> => conversation()),
		run: runTurn,
		continue: continueTurn,
		recordContext,
	} as unknown as TurnPipeline;
	return { pipeline, runTurn, continueTurn, recordContext, completeRun };
}

function userMessage(text: string): UserMessage {
	return { role: "user", content: text, timestamp: 1 };
}

function contextRecord(text: string): SessionContextRecord {
	return {
		type: "test",
		content: [{ type: "text", text }],
		modelVisible: true,
	};
}

function inputRequest(text: string): SessionInputRequest {
	return { payload: { text }, displayText: text };
}

function deferredTurn() {
	let resolve!: (result: TurnResult) => void;
	const promise = new Promise<TurnResult>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

function completedTurn(turnId: string): TurnResult {
	return {
		status: "completed",
		sessionId: "session",
		turnId,
		stopReason: "stop",
		messages: [],
	};
}

function abortedTurn(turnId: string): TurnResult {
	return {
		status: "cancelled",
		sessionId: "session",
		turnId,
		reason: "user stopped",
		messages: [],
	};
}

function conversation(): StoredConversation {
	return {
		sessionId: "session",
		createdAt: 1,
		version: 0,
		messages: [],
		events: [],
	};
}
