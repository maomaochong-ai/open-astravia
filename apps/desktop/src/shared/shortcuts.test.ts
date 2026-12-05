import { describe, expect, it } from "vitest";
import {
	CUSTOMIZABLE_SHORTCUT_ACTIONS,
	findShortcutBindingConflict,
	getEffectiveShortcut,
	isCustomizableShortcutActionId,
	isShortcutActionId,
	isValidShortcutCombo,
	normalizeShortcutBindings,
	normalizeShortcutCombo,
	SHORTCUT_ACTIONS,
} from "./shortcuts.js";

describe("SHORTCUT_ACTIONS", () => {
	it("keeps every default combo valid and already normalized", () => {
		for (const action of SHORTCUT_ACTIONS) {
			expect(isValidShortcutCombo(action.defaultShortcut), action.id).toBe(true);
			expect(normalizeShortcutCombo(action.defaultShortcut), action.id).toBe(action.defaultShortcut);
		}
	});

	it("has no duplicate default bindings inside the same scope", () => {
		for (const action of CUSTOMIZABLE_SHORTCUT_ACTIONS) {
			expect(findShortcutBindingConflict(action.id, action.defaultShortcut, {}), action.id).toBeNull();
		}
	});

	it("keeps workspace switching fixed at Ctrl+1~9 and out of the settings list", () => {
		// 工作空间切换键按位置一一对应，没有自定义的必要；放进设置页只会让列表变长、易误改。
		for (const position of [1, 2, 3, 4, 5, 6, 7, 8, 9] as const) {
			const id = `switch-space-${position}` as const;
			expect(isShortcutActionId(id)).toBe(true);
			expect(isCustomizableShortcutActionId(id)).toBe(false);
			expect(getEffectiveShortcut(id)).toBe(`mod+${position}`);
		}
		expect(CUSTOMIZABLE_SHORTCUT_ACTIONS.some((action) => action.id.startsWith("switch-space-"))).toBe(false);
	});

	it("drops a workspace binding saved by an older build", () => {
		// 旧版允许改这些键；升级后存下的自定义值必须失效，否则 Ctrl+1~9 会被旧配置顶掉。
		expect(normalizeShortcutBindings({ "switch-space-1": "mod+shift+1" })).toEqual({});
	});

	it("exposes UI zoom as app-scope actions, because non-mac builds have no menu", () => {
		// Windows/Linux 没有菜单栏，`app-menu.ts` 在非 mac 上不建菜单，
		// 所以缩放只能靠这三个 app 作用域的动作。
		for (const id of ["zoom-in", "zoom-out", "zoom-reset"] as const) {
			expect(isShortcutActionId(id)).toBe(true);
			expect(getEffectiveShortcut(id)).toMatch(/^mod\+/);
			expect(SHORTCUT_ACTIONS.find((action) => action.id === id)?.scope).toBe("app");
		}
	});

	it("uses = for zoom-in so the combo survives formatShortcut's split on +", () => {
		expect(getEffectiveShortcut("zoom-in")).toBe("mod+=");
		expect(getEffectiveShortcut("zoom-out")).toBe("mod+-");
		expect(getEffectiveShortcut("zoom-reset")).toBe("mod+0");
	});
});
