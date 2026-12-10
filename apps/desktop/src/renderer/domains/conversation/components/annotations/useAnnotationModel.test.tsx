// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActiveSession } from "@shared/store/atoms";
import { useAnnotationModel } from "./useAnnotationModel";

/**
 * 提问要等首帧落地再发出去（`waitForCommittedPaint`），这期间用户可以按停止。
 * 「停止发生在派发之前就不发请求」是模型自己该保证的事，与舞台怎么画无关，
 * 所以钉在这里：UI 用例里那一步要靠 userEvent 的真实耗时去抢 100ms 兜底，跑在
 * 并行 worker 上会假红。
 */
const session = { cwd: "/project", sessionPath: "/history/s.jsonl", runtimeId: "runtime" } as ActiveSession;

describe("useAnnotationModel", () => {
	let ask: ReturnType<typeof vi.fn>;

	beforeEach(() => {
		ask = vi.fn(async () => ({
			id: "note",
			entryId: "reply",
			quote: "quote",
			createdAt: 1,
			turns: [{ question: "Why?", answer: "Because", status: "completed", modelKey: "m" }],
		}));
		Object.assign(window, {
			astravia: {
				messageAnnotations: {
					list: async () => [],
					ask,
					cancel: async () => {},
					onChanged: () => () => {},
				},
			},
		});
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("stops before dispatch when the user cancels during the paint wait", async () => {
		// 首帧门控停在 rAF 上：由用例自己决定什么时候放行。
		const callbacks: FrameRequestCallback[] = [];
		vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
			callbacks.push(callback);
			return callbacks.length;
		});
		const { result } = renderHook(() => useAnnotationModel(session));
		await waitFor(() => expect(result.current.loading).toBe(false));

		// 两步分开：`setDraft` 只在 target 已存在的那一帧才写进草稿表。
		act(() => {
			result.current.setTarget({ id: "note", entryId: "reply", quote: "quote" });
		});
		act(() => {
			result.current.setDraft("Why?");
		});
		act(() => {
			void result.current.send();
		});
		expect(result.current.pending).toBe(true);

		await act(async () => {
			await result.current.cancel();
		});
		await act(async () => {
			while (callbacks.length) callbacks.shift()?.(0);
		});

		expect(ask).not.toHaveBeenCalled();
		await waitFor(() => expect(result.current.pending).toBe(false));
	});

	it("dispatches once the frame lands when the user does not cancel", async () => {
		const callbacks: FrameRequestCallback[] = [];
		vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
			callbacks.push(callback);
			return callbacks.length;
		});
		const { result } = renderHook(() => useAnnotationModel(session));
		await waitFor(() => expect(result.current.loading).toBe(false));

		// 两步分开：`setDraft` 只在 target 已存在的那一帧才写进草稿表。
		act(() => {
			result.current.setTarget({ id: "note", entryId: "reply", quote: "quote" });
		});
		act(() => {
			result.current.setDraft("Why?");
		});
		act(() => {
			void result.current.send();
		});
		await act(async () => {
			while (callbacks.length) callbacks.shift()?.(0);
		});

		await waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
		// 发出去之后草稿清空，回答进列表。
		await waitFor(() => expect(result.current.draft).toBe(""));
	});
});
