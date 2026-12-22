// @vitest-environment jsdom
import { i18n, initI18n } from "@shared/i18n";
import { act, renderHook } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { beforeEach, describe, expect, it } from "vitest";

// 真实的 i18n 与真实的 useChatViewModel；只给 window.astravia 放最小桩（进程外边界）。
const atoms = await import("@shared/store/atoms");
const { useChatViewModel } = await import("./useChatViewModel.js");

const DEFAULT_CWD = "/home/me/.astravia/conversation";

function stubAstraviaWindow(): void {
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			terminal: { capabilities: async () => ({ localPty: true }) },
			window: { isAlwaysOnTop: async () => false, toggleAlwaysOnTop: async () => true },
			i18n: { initialState: { preference: "en", language: "en" }, onLanguageChanged: () => () => {} },
		},
	});
}

describe("the chat header title of the default project follows the app language", () => {
	beforeEach(() => {
		stubAstraviaWindow();
		initI18n();
		const store = getDefaultStore();
		store.set(atoms.defaultConversationCwdAtom, DEFAULT_CWD);
		// 会话还没出现在列表里（列表异步加载）：标题只能退回项目名。
		store.set(atoms.sessionsMapAtom, new Map());
		store.set(atoms.chatMessagesAtom, [] as never);
		store.set(atoms.pendingSessionOpenAtom, null);
		store.set(atoms.pendingSessionCreationAtom, null);
		store.set(atoms.pendingSessionSendAtom, null);
		store.set(atoms.promptAttachmentAtom, null);
		store.set(atoms.pageHeaderTitleAtom, null);
		store.set(atoms.activeSessionAtom, {
			runtimeId: "rt-1",
			sessionPath: "/sessions/not-listed-yet.jsonl",
			cwd: DEFAULT_CWD,
		} as never);
	});

	it("re-translates the fallback title when the language changes and nothing else does", async () => {
		await i18n.changeLanguage("zh");
		renderHook(() => useChatViewModel());
		expect(getDefaultStore().get(atoms.pageHeaderTitleAtom)).toBe("对话");

		await act(async () => {
			await i18n.changeLanguage("en");
		});

		expect(getDefaultStore().get(atoms.pageHeaderTitleAtom)).toBe("Chat");
	});
});
