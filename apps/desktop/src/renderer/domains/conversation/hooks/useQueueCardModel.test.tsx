// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { createConversationUserMessage } from "@shared/conversation";
import { initI18n } from "@shared/i18n";
import {
	activeSessionAtom,
	appshotAttachmentAtom,
	attachedImagesAtom,
	browserCapturesAtom,
	confirmDialogAtom,
	conversationFeedAtom,
	createConversationFeedState,
	inputSegmentsAtom,
	inputValueAtom,
	isCompactingAtom,
	mentionedFilesAtom,
} from "@shared/store/atoms";
import {
	getQueueForSession,
	getStashedRecalledForSession,
	guidedQueueItemIdsBySessionAtom,
	messageQueueBySessionAtom,
	setQueueForSessionAtom,
	stashedRecalledBySessionAtom,
} from "@shared/store/message-queue-atoms";
import { createStore, getDefaultStore, Provider } from "jotai";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useQueueCardModel } from "./useQueueCardModel";

initI18n();

beforeEach(() => {
	const store = getDefaultStore();
	store.set(inputValueAtom, "");
	store.set(inputSegmentsAtom, []);
	store.set(attachedImagesAtom, []);
	store.set(mentionedFilesAtom, []);
	store.set(appshotAttachmentAtom, null);
	store.set(browserCapturesAtom, []);
	store.set(activeSessionAtom, null);
	store.set(confirmDialogAtom, null);
	store.set(messageQueueBySessionAtom, new Map());
	store.set(stashedRecalledBySessionAtom, new Map());
	store.set(guidedQueueItemIdsBySessionAtom, new Map());
	store.set(conversationFeedAtom, createConversationFeedState("session-1"));
	vi.unstubAllGlobals();
});

describe("useQueueCardModel compaction barrier", () => {
	it("只允许压缩屏障前的消息立即发送，并在压缩执行中禁用所有立即发送入口", () => {
		const store = createStore();
		store.set(
			messageQueueBySessionAtom,
			new Map([
				[
					"session-1",
					[
						{ id: "before", behavior: "followUp", kind: "message", displayText: "before" },
						{
							id: "compact",
							behavior: "followUp",
							kind: "context_compaction",
							displayText: "context.compact",
						},
						{ id: "after", behavior: "followUp", kind: "message", displayText: "after" },
					],
				],
			]),
		);
		store.set(isCompactingAtom, false);
		const wrapper = ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>;
		const { result } = renderHook(() => useQueueCardModel("session-1"), { wrapper });

		expect(result.current.items.map((item) => [item.id, item.canSendNow])).toEqual([
			["before", true],
			["compact", false],
			["after", false],
		]);

		act(() => store.set(isCompactingAtom, true));
		expect(result.current.items.find((item) => item.id === "before")?.canSendNow).toBe(false);
	});

	it("撤回把消息移出队列并把完整内容写回输入草稿", async () => {
		const recallQueuedMessage = vi.fn(async () => ({ id: "m1", text: "把这句话改一下" }));
		vi.stubGlobal("astravia", { session: { recallQueuedMessage } });

		const store = getDefaultStore();
		store.set(
			messageQueueBySessionAtom,
			new Map([
				[
					"session-1",
					[
						{ id: "keep", behavior: "followUp", kind: "message", displayText: "留下" },
						{ id: "m1", behavior: "followUp", kind: "message", displayText: "把这句话改一下" },
					],
				],
			]),
		);
		const { result } = renderHook(() => useQueueCardModel("session-1"));

		await act(async () => result.current.onEdit("m1"));

		expect(recallQueuedMessage).toHaveBeenCalledWith("session-1", "m1");
		expect(getQueueForSession(store.get(messageQueueBySessionAtom), "session-1").map((item) => item.id)).toEqual(["keep"]);
		expect(store.get(inputValueAtom)).toBe("把这句话改一下");
	});

	it("撤回失败时既不改草稿，也不把消息从队列里抹掉", async () => {
		const recallQueuedMessage = vi.fn(async () => {
			throw new Error("host gone");
		});
		vi.stubGlobal("astravia", { session: { recallQueuedMessage } });
		vi.spyOn(console, "warn").mockImplementation(() => {});

		const store = getDefaultStore();
		store.set(
			messageQueueBySessionAtom,
			new Map([
				[
					"session-1",
					[
						{ id: "keep", behavior: "followUp", kind: "message", displayText: "留下" },
						{ id: "m2", behavior: "followUp", kind: "message", displayText: "别丢这句" },
					],
				],
			]),
		);
		const { result } = renderHook(() => useQueueCardModel("session-1"));

		await act(async () => result.current.onEdit("m2"));

		expect(store.get(inputValueAtom)).toBe("");
		expect(getQueueForSession(store.get(messageQueueBySessionAtom), "session-1").map((item) => item.id)).toEqual([
			"keep",
			"m2",
		]);
	});

	it("草稿非空时先确认，确认后才把撤回内容写回输入框", async () => {
		const recallQueuedMessage = vi.fn(async () => ({ id: "m1", text: "排队那句" }));
		vi.stubGlobal("astravia", { session: { recallQueuedMessage } });

		const store = getDefaultStore();
		store.set(inputValueAtom, "我正在写");
		store.set(
			messageQueueBySessionAtom,
			new Map([["session-1", [{ id: "m1", behavior: "followUp", kind: "message", displayText: "排队那句" }]]]),
		);
		const { result } = renderHook(() => useQueueCardModel("session-1"));

		await act(async () => result.current.onEdit("m1"));

		expect(recallQueuedMessage).not.toHaveBeenCalled();
		expect(store.get(inputValueAtom)).toBe("我正在写");
		const dialog = store.get(confirmDialogAtom);
		expect(dialog).not.toBeNull();

		await act(async () => dialog?.onConfirm(false));

		expect(recallQueuedMessage).toHaveBeenCalledWith("session-1", "m1");
		expect(store.get(inputValueAtom)).toBe("排队那句");
	});

	it("撤回途中用户新写了草稿，取消覆盖时把撤回内容暂存回抽屉而不是丢掉", async () => {
		let resolveRecall: ((value: { id: string; text: string }) => void) | undefined;
		const recallQueuedMessage = vi.fn(
			() =>
				new Promise<{ id: string; text: string }>((resolve) => {
					resolveRecall = resolve;
				}),
		);
		vi.stubGlobal("astravia", { session: { recallQueuedMessage } });

		const store = getDefaultStore();
		store.set(
			messageQueueBySessionAtom,
			new Map([["session-1", [{ id: "m1", behavior: "followUp", kind: "message", displayText: "撤回那句" }]]]),
		);
		const { result } = renderHook(() => useQueueCardModel("session-1"));

		act(() => result.current.onEdit("m1"));
		act(() => store.set(inputValueAtom, "新写的"));
		await act(async () => {
			resolveRecall?.({ id: "m1", text: "撤回那句" });
			await new Promise((resolve) => setTimeout(resolve, 0));
		});

		const dialog = store.get(confirmDialogAtom);
		expect(dialog).not.toBeNull();
		act(() => dialog?.onCancel?.());

		expect(store.get(inputValueAtom)).toBe("新写的");
		const stashed = getStashedRecalledForSession(store.get(stashedRecalledBySessionAtom), "session-1");
		expect(stashed.map((item) => item.id)).toEqual(["m1"]);
		expect(result.current.items.find((item) => item.id === "m1")?.canSendNow).toBe(false);

		// 暂存条目再次点「撤回修改」时直接回到输入框，并从暂存里移除。
		act(() => store.set(inputValueAtom, ""));
		act(() => result.current.onEdit("m1"));
		expect(store.get(inputValueAtom)).toBe("撤回那句");
		expect(getStashedRecalledForSession(store.get(stashedRecalledBySessionAtom), "session-1")).toEqual([]);
	});

	it("引导直接交给内核通道，条目原样搬运、不在渲染端重发文本", async () => {
		const guideQueuedMessage = vi.fn(async () => "promoted" as const);
		vi.stubGlobal("astravia", { session: { guideQueuedMessage } });
		try {
			const store = getDefaultStore();
			store.set(conversationFeedAtom, {
				...createConversationFeedState("session-1"),
				queuedUsers: [
					createConversationUserMessage({
						id: "user-m3",
						deliveryPhase: "pending",
						text: "换个方向",
					}),
				],
			});
			store.set(
				messageQueueBySessionAtom,
				new Map([
					[
						"session-1",
						[
							{ id: "keep", behavior: "followUp", kind: "message", displayText: "留下" },
							{
								id: "m3",
								behavior: "followUp",
								kind: "message",
								messageId: "user-m3",
								displayText: "换个方向",
							},
						],
					],
				]),
			);
			const { result } = renderHook(() => useQueueCardModel("session-1"));

			await act(async () => result.current.onGuide("m3"));

			expect(guideQueuedMessage).toHaveBeenCalledWith("session-1", "m3");
			// 引导成功即移出队列；后续 queue.changed 回传同一条 steering 也不会重新出现在队列抽屉。
			expect(getQueueForSession(store.get(messageQueueBySessionAtom), "session-1").map((item) => item.id)).toEqual([
				"keep",
			]);
			act(() =>
				store.set(setQueueForSessionAtom, {
					runtimeId: "session-1",
					items: [
						{ id: "keep", behavior: "followUp", kind: "message", displayText: "留下" },
						{
							id: "m3",
							behavior: "steer",
							kind: "message",
							messageId: "user-m3",
							displayText: "换个方向",
						},
					],
				}),
			);
			expect(result.current.items.map((item) => item.id)).toEqual(["keep"]);
			// 对话区立即出现引导气泡并带待注入提示；真实消息落盘时复用同一 messageId 合并。
			const feed = store.get(conversationFeedAtom);
			expect(feed.queuedUsers).toEqual([]);
			expect(feed.items.map((item) => item.id)).toContain("user-m3");
			const guidedUser = feed.items.find((item) => item.id === "user-m3");
			expect(guidedUser?.kind === "user" ? guidedUser.guidePending : undefined).toBe(true);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	// 回执是异步的：渲染时捕获的 fullItems 是一份快照，回执后写回它会把往返期间新入队
	// 的条目一并抹掉（kernel 里还在，界面上却没了）。所以按 id 从当前镜像里摘。
	it("等回执期间新入队的条目不会被引导的回写抹掉", async () => {
		let resolveGuide: ((status: "promoted") => void) | undefined;
		const guideQueuedMessage = vi.fn(
			() =>
				new Promise<"promoted">((resolve) => {
					resolveGuide = resolve;
				}),
		);
		vi.stubGlobal("astravia", { session: { guideQueuedMessage } });
		try {
			const store = getDefaultStore();
			const queued = [
				{ id: "keep", behavior: "followUp" as const, kind: "message" as const, displayText: "留下" },
				{
					id: "m6",
					behavior: "followUp" as const,
					kind: "message" as const,
					messageId: "user-m6",
					displayText: "顺手引导",
				},
			];
			store.set(messageQueueBySessionAtom, new Map([["session-1", queued]]));
			const { result } = renderHook(() => useQueueCardModel("session-1"));

			act(() => result.current.onGuide("m6"));
			act(() => {
				store.set(setQueueForSessionAtom, {
					runtimeId: "session-1",
					items: [...queued, { id: "late", behavior: "followUp", kind: "message", displayText: "刚排进来" }],
				});
			});
			await act(async () => {
				resolveGuide?.("promoted");
				await Promise.resolve();
			});

			const guided = getQueueForSession(store.get(messageQueueBySessionAtom), "session-1");
			expect(guided.map((item) => item.id)).toEqual(["keep", "late"]);
			expect(result.current.items.map((item) => item.id)).toEqual(["keep", "late"]);
			const feed = store.get(conversationFeedAtom);
			const guidedUser = feed.items.find((item) => item.id === "user-m6");
			expect(guidedUser?.kind === "user" ? guidedUser.guidePending : undefined).toBe(true);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it("已处于 steering 的条目不再重复调用引导，避免内核返回 missing 后界面无响应", async () => {
		const guideQueuedMessage = vi.fn(async () => "promoted" as const);
		vi.stubGlobal("astravia", { session: { guideQueuedMessage } });
		try {
			const store = getDefaultStore();
			store.set(
				messageQueueBySessionAtom,
				new Map([
					[
						"session-1",
						[{ id: "m7", behavior: "steer", kind: "message", displayText: "已在回合中" }],
					],
				]),
			);
			const { result } = renderHook(() => useQueueCardModel("session-1"));

			await act(async () => result.current.onGuide("m7"));

			expect(guideQueuedMessage).not.toHaveBeenCalled();
			expect(result.current.items[0]?.behavior).toBe("steer");
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it("空闲态引导直接开新回合后移除已消费条目", async () => {
		const guideQueuedMessage = vi.fn(async () => "started" as const);
		vi.stubGlobal("astravia", { session: { guideQueuedMessage } });
		try {
			const store = getDefaultStore();
			store.set(
				messageQueueBySessionAtom,
				new Map([
					[
						"session-1",
						[
							{ id: "keep", behavior: "followUp", kind: "message", displayText: "留下" },
							{
								id: "m8",
								behavior: "followUp",
								kind: "message",
								messageId: "user-m8",
								displayText: "直接开回合",
							},
						],
					],
				]),
			);
			const { result } = renderHook(() => useQueueCardModel("session-1"));

			await act(async () => result.current.onGuide("m8"));

			expect(getQueueForSession(store.get(messageQueueBySessionAtom), "session-1").map((item) => item.id)).toEqual([
				"keep",
			]);
			const feed = store.get(conversationFeedAtom);
			const guidedUser = feed.items.find((item) => item.id === "user-m8");
			expect(guidedUser?.kind === "user" ? guidedUser.guidePending : undefined).toBe(true);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it("引导报错时不动队列，条目留在原地等用户重试", async () => {
		const guideQueuedMessage = vi.fn(async () => {
			throw new Error("host gone");
		});
		vi.stubGlobal("astravia", { session: { guideQueuedMessage } });
		vi.spyOn(console, "warn").mockImplementation(() => {});
		try {
			const store = getDefaultStore();
			store.set(
				messageQueueBySessionAtom,
				new Map([
					[
						"session-1",
						[
							{ id: "keep", behavior: "followUp", kind: "message", displayText: "留下" },
							{ id: "m4", behavior: "followUp", kind: "message", displayText: "不要重复发" },
						],
					],
				]),
			);
			const { result } = renderHook(() => useQueueCardModel("session-1"));

			await act(async () => result.current.onGuide("m4"));

			expect(getQueueForSession(store.get(messageQueueBySessionAtom), "session-1").map((item) => item.id)).toEqual([
				"keep",
				"m4",
			]);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it("条目已被当前回合消费时内核返回 missing，不做乐观移除", async () => {
		const guideQueuedMessage = vi.fn(async () => "missing" as const);
		vi.stubGlobal("astravia", { session: { guideQueuedMessage } });
		try {
			const store = getDefaultStore();
			store.set(
				messageQueueBySessionAtom,
				new Map([
					[
						"session-1",
						[{ id: "m5", behavior: "followUp", kind: "message", displayText: "已发出去" }],
					],
				]),
			);
			const { result } = renderHook(() => useQueueCardModel("session-1"));

			await act(async () => result.current.onGuide("m5"));

			// 内核说没有这条：镜像不动，交给 queue.changed 回流校正。
			expect(getQueueForSession(store.get(messageQueueBySessionAtom), "session-1").map((item) => item.id)).toEqual([
				"m5",
			]);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it("压缩屏障没有可引导的文本，引导对它不做事", async () => {
		const guideQueuedMessage = vi.fn(async () => "promoted" as const);
		vi.stubGlobal("astravia", { session: { guideQueuedMessage } });
		try {
			const store = getDefaultStore();
			store.set(
				messageQueueBySessionAtom,
				new Map([
					[
						"session-1",
						[
							{
								id: "compact",
								behavior: "followUp",
								kind: "context_compaction",
								displayText: "context.compact",
							},
						],
					],
				]),
			);
			const { result } = renderHook(() => useQueueCardModel("session-1"));

			await act(async () => result.current.onGuide("compact"));

			expect(guideQueuedMessage).not.toHaveBeenCalled();
		} finally {
			vi.unstubAllGlobals();
		}
	});
});
