import { afterEach, describe, expect, it, vi } from "vitest";
import { CUSTOMIZABLE_SHORTCUT_ACTIONS } from "../../../../shared/shortcuts";
import { createOfficialShortcutsApi } from "./plugin-official-shortcuts.js";

afterEach(() => {
	Reflect.deleteProperty(globalThis, "window");
});

describe("createOfficialShortcutsApi", () => {
	it("keeps the action catalog local and routes settings through the capability session", async () => {
		const settings = {
			bindings: [],
			quickPanel: { trigger: "none", postSendBehavior: "foreground" },
		};
		const shortcuts = {
			getSettings: vi.fn().mockResolvedValue(settings),
			setBinding: vi.fn().mockResolvedValue({ bindings: [] }),
			resetBinding: vi.fn().mockResolvedValue({ bindings: [], shortcut: "mod+n" }),
			resetAllBindings: vi.fn().mockResolvedValue({ bindings: [] }),
			setQuickPanelTrigger: vi.fn().mockResolvedValue({
				trigger: "mod",
				postSendBehavior: "foreground",
			}),
			setQuickPanelPostSendBehavior: vi.fn().mockResolvedValue({
				trigger: "mod",
				postSendBehavior: "background",
			}),
		};
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: { astravia: { plugins: { internalCapabilities: { shortcuts } } } },
		});
		const assertOfficial = vi.fn();
		const api = createOfficialShortcutsApi(assertOfficial, "capability-session");

		// 目录由本地 CUSTOMIZABLE_SHORTCUT_ACTIONS 定义，测试直接对照它：写死一份清单会在加新动作时变成假红。
		// 固定的工作空间切换键（Ctrl+1~9）不在插件可见目录里。
		const actions = api.listAvailableActions();
		expect(actions).toEqual(
			CUSTOMIZABLE_SHORTCUT_ACTIONS.map((action) => ({ id: action.id, defaultShortcut: action.defaultShortcut })),
		);
		// 已知的默认值抽一条盯住：命令面板是 mod+t。
		expect(actions).toContainEqual({ id: "open-command-menu", defaultShortcut: "mod+t" });
		expect(actions.some((action) => action.id.startsWith("switch-space-"))).toBe(false);
		await expect(api.get()).resolves.toEqual(settings);
		await expect(api.setBinding("new-session", "mod+shift+n")).resolves.toEqual({ bindings: [] });
		await expect(api.resetBinding("new-session")).resolves.toEqual({ bindings: [], shortcut: "mod+n" });
		await expect(api.resetAllBindings()).resolves.toEqual({ bindings: [] });
		await expect(api.setQuickPanelTrigger("mod")).resolves.toEqual({
			trigger: "mod",
			postSendBehavior: "foreground",
		});
		await expect(api.setQuickPanelBehavior("background")).resolves.toEqual({
			trigger: "mod",
			postSendBehavior: "background",
		});

		expect(assertOfficial).toHaveBeenCalledTimes(7);
		expect(shortcuts.getSettings).toHaveBeenCalledWith("capability-session");
		expect(shortcuts.setBinding).toHaveBeenCalledWith("capability-session", "new-session", "mod+shift+n");
		expect(shortcuts.resetBinding).toHaveBeenCalledWith("capability-session", "new-session");
		expect(shortcuts.resetAllBindings).toHaveBeenCalledWith("capability-session");
		expect(shortcuts.setQuickPanelTrigger).toHaveBeenCalledWith("capability-session", "mod");
		expect(shortcuts.setQuickPanelPostSendBehavior).toHaveBeenCalledWith("capability-session", "background");
	});
});
