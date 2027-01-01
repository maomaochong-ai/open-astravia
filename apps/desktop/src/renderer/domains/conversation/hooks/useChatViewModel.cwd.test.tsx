// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 「在外部应用打开工作区」拿的是 model.cwd。新建页还没有 activeSession，cwd 为 null
 * 时按钮只会把应用启动起来、不带目录（用户看到的是「打开了编辑器但没有项目」）。
 * 这里的合同：没有会话时回退到默认工作区，有会话时仍然用会话自己的 cwd。
 */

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

describe("useChatViewModel 的工作区目录", () => {
	beforeEach(() => {
		stubAstraviaWindow();
		const store = getDefaultStore();
		store.set(atoms.chatMessagesAtom, []);
		store.set(atoms.activeSessionAtom, null);
		store.set(atoms.pendingSessionOpenAtom, null);
		store.set(atoms.pendingSessionCreationAtom, null);
		store.set(atoms.pendingSessionSendAtom, null);
		store.set(atoms.defaultConversationCwdAtom, "/repo/default");
	});

	it("新建页没有会话时回退到默认工作区", async () => {
		const { result } = renderHook(() => useChatViewModel());

		expect(result.current.model.cwd).toBe("/repo/default");
	});

	it("有会话时用会话自己的 cwd", async () => {
		const store = getDefaultStore();
		store.set(atoms.activeSessionAtom, {
			runtimeId: "rt-1",
			sessionPath: "/sessions/a.jsonl",
			cwd: "/repo/a",
		} as never);

		const { result } = renderHook(() => useChatViewModel());

		expect(result.current.model.cwd).toBe("/repo/a");
	});

	// 切会话时 activeSession 先被清空、新会话还在 hydrate。这一帧若退回默认工作区，
	// 活动面板的整列页签（文件树 / Git）会按另一个目录重挂，等新会话到位再拆回来。
	it("打开已有会话的过渡期用 pending 的目标 cwd", async () => {
		const store = getDefaultStore();
		store.set(atoms.pendingSessionOpenAtom, {
			cwd: "/repo/b",
			sessionPath: "/sessions/b.jsonl",
			interactionId: "open-1",
		});

		const { result } = renderHook(() => useChatViewModel());

		expect(result.current.model.cwd).toBe("/repo/b");
	});

	it("新建会话的过渡期同样用 pending 的 cwd", async () => {
		const store = getDefaultStore();
		store.set(atoms.pendingSessionCreationAtom, { cwd: "/repo/c", interactionId: "create-1" });

		const { result } = renderHook(() => useChatViewModel());

		expect(result.current.model.cwd).toBe("/repo/c");
	});

	it("独立模式的 scope 在待打开 / 新建过渡期与最终会话共用同一标识", async () => {
		const store = getDefaultStore();
		store.set(atoms.pendingSessionOpenAtom, {
			cwd: "/repo/b",
			sessionPath: "/sessions/b.jsonl",
			interactionId: "open-1",
		});
		const opening = renderHook(() => useChatViewModel());
		expect(opening.result.current.model.standaloneScope).toBe("/sessions/b.jsonl");
		opening.unmount();

		store.set(atoms.pendingSessionOpenAtom, null);
		store.set(atoms.pendingSessionCreationAtom, {
			cwd: "/repo/c",
			interactionId: "create-1",
			newSessionDraftKey: "new:/repo/c",
		});
		const creating = renderHook(() => useChatViewModel());
		expect(creating.result.current.model.standaloneScope).toBe("new:/repo/c");
		creating.unmount();
	});
});
