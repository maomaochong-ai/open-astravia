import { describe, expect, it } from "vitest";
import { enqueueTeamOutbox, removeTeamOutboxEntry, shouldQueueTeamSend, takeTeamOutboxHead } from "./team-send-queue";

describe("shouldQueueTeamSend", () => {
	const idle = { status: "ready", hasInFlightSend: false, hasSession: true } as const;

	it("空闲时直接发送", () => {
		expect(shouldQueueTeamSend(idle)).toBe(false);
	});

	// 回归：判定以前看 IPC 在飞状态，而它在 IPC 返回时就清零，于是流式期间也算「空闲」，
	// 第二条消息被当成新一轮请求直接发出去（用户看到的「没进队列」）。
	it("流式、发送中、取消中都入队", () => {
		for (const status of ["sending", "streaming", "cancelling"] as const) {
			expect(shouldQueueTeamSend({ ...idle, status })).toBe(true);
		}
	});

	it("已有一次发送在飞时入队，即使状态已回 ready", () => {
		expect(shouldQueueTeamSend({ ...idle, hasInFlightSend: true })).toBe(true);
	});

	it("引导不排队，没有会话也不排队", () => {
		expect(shouldQueueTeamSend({ ...idle, status: "streaming", behavior: "steer" })).toBe(false);
		expect(shouldQueueTeamSend({ ...idle, status: "streaming", hasSession: false })).toBe(false);
	});
});

describe("outbox 队列操作", () => {
	const entry = (requestId: string) => ({ requestId, text: requestId });

	it("按到达顺序入队与出队", () => {
		const queue = enqueueTeamOutbox(enqueueTeamOutbox([], entry("a")), entry("b"));
		expect(queue.map((item) => item.requestId)).toEqual(["a", "b"]);
		const first = takeTeamOutboxHead(queue);
		expect(first.head?.requestId).toBe("a");
		expect(first.rest.map((item) => item.requestId)).toEqual(["b"]);
	});

	it("空队没有队首", () => {
		expect(takeTeamOutboxHead([])).toEqual({ rest: [] });
	});

	it("撤回只移除指定条目，其余顺序不变", () => {
		const queue = [entry("a"), entry("b"), entry("c")];
		expect(removeTeamOutboxEntry(queue, "b").map((item) => item.requestId)).toEqual(["a", "c"]);
		expect(removeTeamOutboxEntry(queue, "missing")).toHaveLength(3);
	});
});
