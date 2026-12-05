import { describe, expect, it } from "vitest";
import { reconcileSettingsTab } from "./reconcile-settings-tab";

/**
 * 设置页的 `?section=` 与 `$tab` 是两段独立地址。
 *
 * 现场：URL 上残留了一个属于「外观」tab 的 section，却停在「存储空间」页——旧实现会
 * 据此把用户拽到外观页，看起来就是「点侧栏会话，却跳到了设置页的另一个地方」。
 */
const TABS = new Set(["general", "appearance", "storage", "context", "mcp"]);

describe("reconcileSettingsTab", () => {
	it("没有 section 或 section 属于当前 tab 时什么都不做", () => {
		expect(
			reconcileSettingsTab({
				activeTab: "storage",
				targetSection: undefined,
				validTabKeys: TABS,
				navigationNonce: undefined,
			}),
		).toEqual({ kind: "none" });

		expect(
			reconcileSettingsTab({
				activeTab: "storage",
				targetSection: { id: "storage-sessions", tab: "storage" },
				validTabKeys: TABS,
				navigationNonce: undefined,
			}),
		).toEqual({ kind: "none" });
	});

	it("section 属于别的 tab 且没有导航序号时，清掉 section 而不是换 tab", () => {
		// 这就是「点侧栏会话却被带到设置页别处」的那条路径。
		expect(
			reconcileSettingsTab({
				activeTab: "storage",
				targetSection: { id: "appearance-theme", tab: "appearance" },
				validTabKeys: TABS,
				navigationNonce: undefined,
			}),
		).toEqual({ kind: "drop-section", tab: "storage" });
	});

	it("带导航序号（真的点了深链）才跟随 section 换 tab", () => {
		expect(
			reconcileSettingsTab({
				activeTab: "storage",
				targetSection: { id: "appearance-theme", tab: "appearance" },
				validTabKeys: TABS,
				navigationNonce: "1",
			}),
		).toEqual({ kind: "follow-section", tab: "appearance", section: "appearance-theme" });
	});

	it("目标 tab 不可见时保持不动", () => {
		expect(
			reconcileSettingsTab({
				activeTab: "storage",
				targetSection: { id: "hidden-thing", tab: "hidden" },
				validTabKeys: TABS,
				navigationNonce: "1",
			}),
		).toEqual({ kind: "none" });
	});

	it("mcp 的 section 交给独立重定向处理，这里不碰", () => {
		expect(
			reconcileSettingsTab({
				activeTab: "storage",
				targetSection: { id: "mcp-servers", tab: "mcp" },
				validTabKeys: TABS,
				navigationNonce: "1",
			}),
		).toEqual({ kind: "none" });
	});
});
