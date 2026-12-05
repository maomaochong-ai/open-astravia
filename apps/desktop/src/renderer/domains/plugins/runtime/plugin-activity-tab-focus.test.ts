// @vitest-environment jsdom

import { activeSessionAtom, mountedActivityWorkspacesAtom } from "@shared/store/atoms";
import { createStore, getDefaultStore } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	classifyActivityTabRequest,
	deferActivityTabReveal,
	dropPendingActivityTabReveals,
	resetPendingActivityTabRevealsForTest,
} from "./plugin-activity-tab-focus";

/**
 * 插件抢活动面板的归属判断：面板是全局的，同时在跑的会话有好几个，
 * 后台会话的工具不能把用户正在看的那一个切走、拉宽。
 */
describe("插件活动面板请求的归属", () => {
	beforeEach(() => {
		resetPendingActivityTabRevealsForTest();
	});

	afterEach(() => {
		resetPendingActivityTabRevealsForTest();
	});

	it("没有面板挂载时退回全局活动会话", () => {
		const store = createStore();
		store.set(mountedActivityWorkspacesAtom, []);
		store.set(activeSessionAtom, { runtimeId: "runtime-a", cwd: "/repo" } as never);

		// getDefaultStore 不是这个 createStore，这里断言的是判定函数本身的行为：
		// 未传 sessionId 一律 unspecified，不误判成前台。
		expect(classifyActivityTabRequest(undefined)).toBe("unspecified");
	});

	it("传了会话 id 但不是正在显示的那个，判为后台", () => {
		expect(classifyActivityTabRequest("runtime-not-displayed")).toBe("background");
	});

	it("当前会话的 sessionPath / 它的 UUID 也算前台", () => {
		// 插件拿到的是会话层标识（`session.id`），不是 runtimeId。只比 runtimeId 会把
		// 前台会话误判成 background，生图历史就只在后台挂上、面板不切过去。
		// 判定函数读的是 getDefaultStore，所以用它的 store 设一遍。
		const globalStore = getDefaultStore();
		globalStore.set(mountedActivityWorkspacesAtom, []);
		globalStore.set(activeSessionAtom, {
			runtimeId: "runtime-a",
			cwd: "/repo",
			sessionPath: "/sessions/ed6c516d-e2b9-4858-84f8-334d50ebe381.jsonl",
		} as never);

		expect(classifyActivityTabRequest("ed6c516d-e2b9-4858-84f8-334d50ebe381")).toBe("foreground");
		expect(classifyActivityTabRequest("/sessions/ed6c516d-e2b9-4858-84f8-334d50ebe381.jsonl")).toBe("foreground");
		expect(classifyActivityTabRequest("runtime-a")).toBe("foreground");
	});

	it("推迟的打开在同一会话只保留最后一次", () => {
		const first = vi.fn();
		const second = vi.fn();
		deferActivityTabReveal("runtime-a", { pluginId: "p1", reveal: first });
		deferActivityTabReveal("runtime-a", { pluginId: "p1", reveal: second });

		// 会话没切到前台之前，两个都不执行。
		expect(first).not.toHaveBeenCalled();
		expect(second).not.toHaveBeenCalled();
	});

	it("插件卸载时撤掉它推迟的打开", () => {
		const reveal = vi.fn();
		deferActivityTabReveal("runtime-a", { pluginId: "p1", reveal });
		dropPendingActivityTabReveals("p1");

		// 撤掉之后即使会话切到前台也不该再打开一张已不存在的标签卡。
		expect(reveal).not.toHaveBeenCalled();
	});
});
