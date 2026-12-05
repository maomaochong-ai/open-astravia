// @vitest-environment jsdom

import type { PluginPermission } from "@astravia-org/plugin-sdk";
import type { InstalledPlugin } from "@preload/api";
import {
	activeSessionAtom,
	activityPanelOpenAtom,
	activityPanelTabByProjectAtom,
	activityPanelWidthAtom,
	activityPanelWidthModeAtom,
	attachedPluginTabsAtom,
	mountedActivityWorkspacesAtom,
	resetActivityPanelWidthAtom,
	setActivityPanelWidthTabAtom,
} from "@shared/store/atoms";
import { getDefaultStore } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PluginLocalContributions } from "./plugin-local-contributions";
import { createPluginUiApi } from "./plugin-ui-context";

const CWD = "/work/project";
const CANVAS = "plugin:demo-plugin:canvas";

function createUi(pluginId = "demo-plugin") {
	return createPluginUiApi({
		plugin: {
			id: pluginId,
			name: "Demo",
			permissions: ["ui.slot.activity-tab"] as PluginPermission[],
			grantedPermissions: ["ui.slot.activity-tab"] as PluginPermission[],
		} as unknown as InstalledPlugin,
		contributions: new PluginLocalContributions(),
		onChanged: () => {},
		disposers: [],
		agentContributions: { handlers: [] } as never,
		capabilitySessionId: "session-1",
	});
}

/** 用户在当前选中的卡上拖出一个宽度。 */
function userDrags(px: number): void {
	getDefaultStore().set(activityPanelWidthAtom, px);
}

describe("插件打开标签卡时的宽度", () => {
	beforeEach(() => {
		vi.spyOn(console, "info").mockImplementation(() => undefined);
		vi.spyOn(console, "debug").mockImplementation(() => undefined);
		const store = getDefaultStore();
		store.set(activeSessionAtom, { cwd: CWD, runtimeId: "runtime-1", sessionPath: "/sessions/1.jsonl" });
		store.set(attachedPluginTabsAtom, new Map([[CWD, ["demo-plugin:canvas"]]]));
		store.set(activityPanelTabByProjectAtom, new Map());
		store.set(mountedActivityWorkspacesAtom, [{ id: CWD, cwd: CWD, runtimeIds: ["runtime-1"] }]);
		store.set(activityPanelOpenAtom, false);
		// 每个用例从「停在待办、所有卡都没拖过」开始。
		store.set(setActivityPanelWidthTabAtom, CANVAS);
		store.set(resetActivityPanelWidthAtom);
		store.set(setActivityPanelWidthTabAtom, "todo");
		store.set(resetActivityPanelWidthAtom);
	});

	// 面板宽度瞬间到位、靠 transform 滑出：宽度晚一拍才变就是滑完再猛地一拉。
	it("翻开面板那一刻已经是这张卡的宽度", () => {
		const store = getDefaultStore();
		let modeWhenOpened: unknown = null;
		const unsubscribe = store.sub(activityPanelOpenAtom, () => {
			modeWhenOpened = store.get(activityPanelWidthModeAtom);
		});

		createUi().openActivityTab("canvas", { width: "max" });
		unsubscribe();

		expect(store.get(activityPanelOpenAtom)).toBe(true);
		expect(modeWhenOpened).toEqual({ kind: "max" });
	});

	it("插件要的宽度只属于它的卡：切回普通卡恢复 360", () => {
		const store = getDefaultStore();
		createUi().openActivityTab("canvas", { width: "max" });
		store.set(setActivityPanelWidthTabAtom, "todo");
		expect(store.get(activityPanelWidthModeAtom)).toEqual({ kind: "fixed", px: 360 });
	});

	it("用户在这张卡上拖过就以用户为准，插件再打开（含 activate 重放）也不冲掉", () => {
		const store = getDefaultStore();
		createUi().openActivityTab("canvas", { width: "max" });
		userDrags(640);

		// 再打开两次（含 activate 重放）：用户拖过的 640 不该被冲掉。
		createUi().openActivityTab("canvas", { width: "max" });
		createUi().openActivityTab("canvas", { width: "max" });

		expect(store.get(activityPanelWidthModeAtom)).toEqual({ kind: "fixed", px: 640 });
	});

	it("不给宽度的标签卡与普通卡共用用户宽度", () => {
		const store = getDefaultStore();
		userDrags(500);
		createUi().openActivityTab("history");
		expect(store.get(activityPanelWidthModeAtom)).toEqual({ kind: "fixed", px: 500 });
	});

	it("注册时声明 defaultWidth 的卡，用户直接点开也拉满", () => {
		const store = getDefaultStore();
		createUi().registerActivityTab({ id: "studio", label: "Studio", component: () => null, defaultWidth: "max" });
		store.set(setActivityPanelWidthTabAtom, "plugin:demo-plugin:studio");
		expect(store.get(activityPanelWidthModeAtom)).toEqual({ kind: "max" });
	});

	it("拒绝非法的 defaultWidth", () => {
		expect(() =>
			createUi().registerActivityTab({ id: "bad", label: "Bad", component: () => null, defaultWidth: Number.NaN }),
		).toThrow("defaultWidth");
	});

	it("别的项目里的卡被打开，不改前台面板的宽度", () => {
		const store = getDefaultStore();
		createUi().openActivityTab("canvas", { width: "max", cwd: "/work/other" });
		expect(store.get(activityPanelWidthModeAtom)).toEqual({ kind: "fixed", px: 360 });
	});
});

describe("setActivityPanelWidth：标签卡内部切换模式的临时宽度", () => {
	beforeEach(() => {
		const store = getDefaultStore();
		store.set(mountedActivityWorkspacesAtom, [{ id: CWD, cwd: CWD, runtimeIds: ["runtime-1"] }]);
		store.set(setActivityPanelWidthTabAtom, "todo");
		store.set(resetActivityPanelWidthAtom);
	});

	it("只对插件自己正在显示的卡生效，切走即失效，不改用户宽度", () => {
		const store = getDefaultStore();
		store.set(setActivityPanelWidthTabAtom, "plugin:demo-plugin:changes");
		createUi().setActivityPanelWidth("max");
		expect(store.get(activityPanelWidthModeAtom)).toEqual({ kind: "max" });

		store.set(setActivityPanelWidthTabAtom, "todo");
		expect(store.get(activityPanelWidthModeAtom)).toEqual({ kind: "fixed", px: 360 });
		store.set(setActivityPanelWidthTabAtom, "plugin:demo-plugin:changes");
		expect(store.get(activityPanelWidthModeAtom)).toEqual({ kind: "fixed", px: 360 });
	});

	it("别的插件或内置卡在前台时忽略", () => {
		const store = getDefaultStore();
		store.set(setActivityPanelWidthTabAtom, "plugin:other-plugin:panel");
		createUi().setActivityPanelWidth("max");
		store.set(setActivityPanelWidthTabAtom, "todo");
		createUi().setActivityPanelWidth(900);
		expect(store.get(activityPanelWidthModeAtom)).toEqual({ kind: "fixed", px: 360 });
	});
});
