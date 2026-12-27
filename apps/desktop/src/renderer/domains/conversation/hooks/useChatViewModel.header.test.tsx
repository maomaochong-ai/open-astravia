// @vitest-environment jsdom
import { act, render, renderHook } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { useLayoutEffect } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 发送链路级联提交的合同：ChatView 把 actions/header memo 成 header slot 元素写进
 * 全局 pageHeader atom。发送/流式期间消息数组高频换引用，若 actions/header 跟着换
 * 引用，每条消息都会多一轮 RootLayout header 提交；activeSession 的无关字段（token
 * 计数等）变动也不得触发重算。
 */

// t 固定为稳定引用，与真实 react-i18next 行为一致（同一 i18n 实例下 t 身份稳定）。
vi.mock("react-i18next", () => {
	const t = (key: string) => key;
	return { useTranslation: () => ({ t, i18n: { language: "zh" } }) };
});

const { useChatViewModel } = await import("./useChatViewModel.js");
const atoms = await import("@shared/store/atoms");

function stubAstraviaWindow(): void {
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			terminal: { capabilities: async () => ({ localPty: true }) },
			window: {
				isAlwaysOnTop: async () => false,
				toggleAlwaysOnTop: async () => true,
			},
		},
	});
}

function makeActiveSession(extra: Record<string, unknown> = {}) {
	return {
		runtimeId: "rt-1",
		sessionPath: "/sessions/a.jsonl",
		cwd: "/repo/a",
		...extra,
	} as unknown as ReturnType<typeof getDefaultStore>["get"] extends never ? never : never;
}

describe("useChatViewModel 引用稳定性", () => {
	beforeEach(() => {
		stubAstraviaWindow();
		const store = getDefaultStore();
		store.set(atoms.chatMessagesAtom, [
			{ id: "m1", role: "user", blocks: [{ type: "text", text: "hi" }] },
		] as never);
		store.set(atoms.activeSessionAtom, makeActiveSession() as never);
		store.set(atoms.pendingSessionOpenAtom, null);
		store.set(atoms.pendingSessionCreationAtom, null);
		store.set(atoms.pendingSessionSendAtom, null);
	});

	it("创建完成后移除创建标签，但保留首条请求的忙碌状态", async () => {
		const store = getDefaultStore();
		store.set(atoms.pendingSessionCreationAtom, { cwd: "/repo/a", interactionId: "send-1" });
		store.set(atoms.pendingSessionSendAtom, { messageId: "message-1", interactionId: "send-1" });
		const { result } = renderHook(() => useChatViewModel());
		expect(result.current.model.pendingLabel).toBe("messageList.assistantMessage.creatingSession");
		expect(result.current.model.isStreaming).toBe(true);
		await act(async () => store.set(atoms.pendingSessionCreationAtom, null));
		expect(result.current.model.pendingLabel).toBeUndefined();
		expect(result.current.model.isStreaming).toBe(true);
	});

	it("追加消息（非空→非空）不改变 actions / header 引用", () => {
		const { result, rerender } = renderHook(() => useChatViewModel());
		const firstActions = result.current.actions;
		const firstHeader = result.current.model.header;

		act(() => {
			const store = getDefaultStore();
			const prev = store.get(atoms.chatMessagesAtom);
			store.set(atoms.chatMessagesAtom, [
				...prev,
				{ id: "m2", role: "user", blocks: [{ type: "text", text: "again" }] },
			] as never);
		});
		rerender();

		expect(result.current.actions).toBe(firstActions);
		expect(result.current.model.header).toBe(firstHeader);
	});

	it("追加流式消息不引起 ChatView 外壳重渲染", () => {
		const renders = { count: 0 };
		renderHook(() => {
			renders.count += 1;
			return useChatViewModel();
		});
		const before = renders.count;

		act(() => {
			const store = getDefaultStore();
			const prev = store.get(atoms.chatMessagesAtom);
			store.set(atoms.chatMessagesAtom, [
				...prev,
				{ id: "m3", role: "assistant", blocks: [{ type: "text", text: "delta" }] },
			] as never);
		});

		// useChatViewModel 不再订阅整份消息数组；只有空/非空状态翻转才更新外壳。
		expect(renders.count).toBe(before);
	});

	it("activeSession 无关字段变动不改变 header 引用与 sessionId", () => {
		const { result, rerender } = renderHook(() => useChatViewModel());
		const firstHeader = result.current.model.header;

		act(() => {
			getDefaultStore().set(
				atoms.activeSessionAtom,
				makeActiveSession({ contextUsage: { used: 1234 } }) as never,
			);
		});
		rerender();

		expect(result.current.model.header).toBe(firstHeader);
		expect(result.current.model.sessionId).toBe("/sessions/a.jsonl");
	});

	it("空列表→有消息才更新 header（导出按钮可用性翻转）", () => {
		act(() => {
			getDefaultStore().set(atoms.chatMessagesAtom, [] as never);
		});
		const { result, rerender } = renderHook(() => useChatViewModel());
		expect(result.current.model.header.exportDisabled).toBe(true);

		act(() => {
			getDefaultStore().set(atoms.chatMessagesAtom, [
				{ id: "m1", role: "user", blocks: [{ type: "text", text: "hi" }] },
			] as never);
		});
		rerender();
		expect(result.current.model.header.exportDisabled).toBe(false);
	});

	it("打开已有会话时用目标路径稳定列表身份，并进入历史预览模式", () => {
		const { result, rerender } = renderHook(() => useChatViewModel());

		act(() => {
			getDefaultStore().set(atoms.pendingSessionOpenAtom, {
				cwd: "/repo/b",
				sessionPath: "/sessions/b.jsonl",
				interactionId: "open-b",
			});
			getDefaultStore().set(atoms.activeSessionAtom, null);
		});
		rerender();

		expect(result.current.model.sessionId).toBe("/sessions/b.jsonl");
	});

	it("首帧布局阶段就写入会话标题，卸载时复位，避免先露出回退标题", () => {
		const store = getDefaultStore();
		let titleInLayout: string | null | undefined;

		function Model(): null {
			useChatViewModel();
			return null;
		}
		// 兄弟节点按挂载顺序跑 layout effect：Model 在前，Probe 在布局阶段就能读到标题。
		function Probe(): null {
			useLayoutEffect(() => {
				titleInLayout = store.get(atoms.pageHeaderTitleAtom);
			}, [store]);
			return null;
		}

		const { unmount } = render(
			<>
				<Model />
				<Probe />
			</>,
		);

		expect(titleInLayout).toBeTruthy();
		expect(store.get(atoms.pageHeaderTitleAtom)).toBe(titleInLayout);

		unmount();
		expect(store.get(atoms.pageHeaderTitleAtom)).toBeNull();
	});
});
