// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { messageQueueBySessionAtom } from "@shared/store/message-queue-atoms";
import { useTeamQueueSource } from "./useTeamQueueSource";

type QueueEvent = { type: "queue.changed"; paused: boolean; entries: readonly unknown[] };

let listeners: Array<(event: QueueEvent) => void> = [];
let unsubscribed = 0;
const getQueueState = vi.fn();
const subscribe = vi.fn(async (_runtimeId: string, handler: (event: QueueEvent) => void) => {
	listeners.push(handler);
	return () => {
		listeners = listeners.filter((candidate) => candidate !== handler);
		unsubscribed += 1;
	};
});

beforeEach(() => {
	listeners = [];
	unsubscribed = 0;
	getQueueState.mockReset();
	subscribe.mockClear();
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: { session: { getQueueState, subscribe } },
	});
	getDefaultStore().set(messageQueueBySessionAtom, new Map());
});

afterEach(() => {
	cleanup();
});

describe("useTeamQueueSource", () => {
	it("mirrors the coordination runtime queue and follows queue.changed", async () => {
		getQueueState.mockResolvedValue({
			paused: false,
			entries: [{ id: "queued-1", displayText: "先发这条", behavior: "followUp", kind: "message" }],
		});
		const { result } = renderHook(() => useTeamQueueSource("runtime-1"));

		await waitFor(() => expect(result.current.items).toHaveLength(1));
		expect(result.current.items[0]?.displayText).toBe("先发这条");
		expect(subscribe).toHaveBeenCalledWith("runtime-1", expect.any(Function));

		act(() => {
			for (const listener of listeners) {
				listener({
					type: "queue.changed",
					paused: true,
					entries: [
						{ id: "queued-1", displayText: "先发这条", behavior: "followUp", kind: "message" },
						{ id: "queued-2", displayText: "再发这条", behavior: "steer", kind: "message" },
					],
				});
			}
		});

		await waitFor(() => expect(result.current.items).toHaveLength(2));
		expect(result.current.paused).toBe(true);
	});

	it("does nothing without a coordination runtime and unsubscribes on unmount", async () => {
		getQueueState.mockResolvedValue({ paused: false, entries: [] });
		const { unmount } = renderHook(() => useTeamQueueSource(null));
		expect(getQueueState).not.toHaveBeenCalled();
		expect(subscribe).not.toHaveBeenCalled();

		cleanup();
		const mounted = renderHook(() => useTeamQueueSource("runtime-2"));
		await waitFor(() => expect(subscribe).toHaveBeenCalled());
		mounted.unmount();
		await waitFor(() => expect(unsubscribed).toBe(1));
		unmount();
	});

	it("survives a missing runtime when the queue snapshot rejects", async () => {
		getQueueState.mockRejectedValue(new Error("unknown session"));
		const { result } = renderHook(() => useTeamQueueSource("runtime-3"));
		await waitFor(() => expect(subscribe).toHaveBeenCalled());
		expect(result.current.items).toHaveLength(0);
	});
});
