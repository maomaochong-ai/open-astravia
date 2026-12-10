import type { UserMessage } from "@astravia/ai";
import { describe, expect, it, vi } from "vitest";
import { SessionInputQueue } from "./session-input-queue.js";

function message(text: string): UserMessage {
	return { role: "user", content: text, timestamp: 0 };
}

describe("SessionInputQueue.recall", () => {
	it("atomically removes a queued message and returns its full entry", () => {
		const queue = new SessionInputQueue();
		const { id } = queue.enqueueRequestWithId("followUp", { payload: {}, displayText: "request" });

		const recalled = queue.recall(id);

		expect(recalled?.id).toBe(id);
		expect(recalled?.behavior).toBe("followUp");
		expect(recalled?.input.request?.displayText).toBe("request");
		expect(queue.pendingCount).toBe(0);
	});

	it("recalls steering entries too, and notifies the host mirror", () => {
		const onChange = vi.fn();
		const queue = new SessionInputQueue({ onChange });
		const { id } = queue.enqueueWithId("steer", { message: message("now") });
		onChange.mockClear();

		expect(queue.recall(id)?.behavior).toBe("steer");
		expect(queue.pendingCount).toBe(0);
		expect(onChange).toHaveBeenCalledTimes(1);
	});

	it("keeps internal control signals and queued operations out of reach", () => {
		// 这两类条目借队列排序，但不是用户能编辑的消息：撤回会破坏会话内部顺序。
		const queue = new SessionInputQueue();
		queue.enqueueFollowUps([message("policy")], { internal: true });
		const { id: operationId } = queue.enqueueOperationWithId({ type: "context.compact" });
		const internalId = queue.list().entries.find((entry) => entry.internal)?.id;
		if (!internalId) throw new Error("missing internal entry");

		expect(queue.recall(internalId)).toBeUndefined();
		expect(queue.recall(operationId)).toBeUndefined();
		expect(queue.pendingCount).toBe(2);
	});

	it("still recalls while the queue is paused, and leaves unknown ids alone", () => {
		const queue = new SessionInputQueue();
		const { id } = queue.enqueueWithId("followUp", { message: message("waiting") });
		queue.pause();

		expect(queue.recall("missing")).toBeUndefined();
		expect(queue.recall(id)?.input.message?.content).toBe("waiting");
		expect(queue.paused).toBe(true);
	});

	it("does not consume the entry twice", () => {
		const queue = new SessionInputQueue();
		const { id } = queue.enqueueWithId("followUp", { message: message("once") });

		expect(queue.recall(id)).toBeDefined();
		expect(queue.recall(id)).toBeUndefined();
	});
});
