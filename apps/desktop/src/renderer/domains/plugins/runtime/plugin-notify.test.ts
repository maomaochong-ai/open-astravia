// @vitest-environment jsdom

import type { InstalledPlugin } from "@preload/api";
import { toastsAtom } from "@shared/store/toast-atoms";
import { getDefaultStore } from "jotai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PluginLocalContributions } from "./plugin-local-contributions";
import { createPluginUiApi } from "./plugin-ui-context";

function createUi() {
	const plugin = {
		id: "git",
		name: "Git",
		permissions: [],
		grantedPermissions: [],
		defaultLocale: "zh",
		activeVersion: "0.9.0",
		locales: {},
	} as unknown as InstalledPlugin;
	return createPluginUiApi({
		plugin,
		contributions: new PluginLocalContributions(),
		onChanged: () => {},
		disposers: [],
		agentContributions: { handlers: [] } as never,
		capabilitySessionId: "session-1",
	});
}

afterEach(() => {
	getDefaultStore().set(toastsAtom, []);
	vi.restoreAllMocks();
});

describe("plugin notify", () => {
	it("把失败原因写进 toast 正文并保留复制堆栈动作", () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		const ui = createUi();
		ui.notify({
			message: "拉取失败",
			error: new Error("fatal: unable to access repository\nmore detail"),
		});

		const toasts = getDefaultStore().get(toastsAtom);
		expect(toasts).toHaveLength(1);
		expect(toasts[0]).toMatchObject({
			variant: "error",
			title: "Git",
			message: "拉取失败：fatal: unable to access repository",
			durationMs: 0,
		});
		expect(toasts[0]?.action?.label).toBe("复制堆栈");
	});

	it("正文已包含同样原因时不重复拼接", () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		const ui = createUi();
		ui.notify({ message: "fatal: connection refused", error: new Error("fatal: connection refused") });

		const toast = getDefaultStore().get(toastsAtom)[0];
		expect(toast?.message).toBe("fatal: connection refused");
	});

	it("相同失败连续触发只保留最新一条", () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		const ui = createUi();
		ui.notify({ message: "拉取失败", error: new Error("fatal: connection refused") });
		ui.notify({ message: "拉取失败", error: new Error("fatal: connection refused") });

		expect(getDefaultStore().get(toastsAtom)).toHaveLength(1);
	});
});
