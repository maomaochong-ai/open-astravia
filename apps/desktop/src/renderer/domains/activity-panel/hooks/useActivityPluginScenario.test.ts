// @vitest-environment jsdom

import { currentScenarioAtom, pendingSessionCreationAtom, pendingSessionOpenAtom } from "@shared/store/atoms";
import { act, renderHook } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { beforeEach, describe, expect, it } from "vitest";
import { useActivityPluginScenario } from "./useActivityPluginScenario";

/**
 * 打开已有会话时 `currentScenario` 会先被清空、等 `session.getState` 回来才提交。
 * 这段窗口里活动面板不能丢掉插件页签，否则整列 tab 会卸一次再挂回来。
 */
describe("useActivityPluginScenario", () => {
	beforeEach(() => {
		const store = getDefaultStore();
		store.set(currentScenarioAtom, "conversation");
		store.set(pendingSessionOpenAtom, null);
		store.set(pendingSessionCreationAtom, null);
	});

	it("steady state follows the global scenario", () => {
		const { result } = renderHook(() => useActivityPluginScenario());
		expect(result.current).toBe("conversation");
	});

	it("keeps the last known scenario while a session switch is in flight", () => {
		const store = getDefaultStore();
		const { result } = renderHook(() => useActivityPluginScenario());

		act(() => {
			store.set(pendingSessionOpenAtom, {
				cwd: "/repo/b",
				sessionPath: "/sessions/b.jsonl",
				interactionId: "open-1",
			});
			store.set(currentScenarioAtom, null);
		});

		expect(result.current).toBe("conversation");
	});

	it("prefers the incoming scenario over the remembered one", () => {
		const store = getDefaultStore();
		const { result } = renderHook(() => useActivityPluginScenario());

		act(() => {
			store.set(pendingSessionCreationAtom, { cwd: "/repo/c", interactionId: "create-1" });
			store.set(currentScenarioAtom, "automation");
		});

		expect(result.current).toBe("automation");
	});

	// fail-closed：切换结束仍没有场景时不能把上一个会话的场景留在面板上。
	it("reports no scenario once the switch settles without one", () => {
		const store = getDefaultStore();
		const { result } = renderHook(() => useActivityPluginScenario());

		act(() => {
			store.set(pendingSessionCreationAtom, { cwd: "/repo/c", interactionId: "create-1" });
		});
		expect(result.current).toBe("conversation");

		act(() => {
			store.set(pendingSessionCreationAtom, null);
			store.set(currentScenarioAtom, null);
		});
		expect(result.current).toBeUndefined();
	});
});
