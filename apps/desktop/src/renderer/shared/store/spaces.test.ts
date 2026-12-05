import { describe, expect, it } from "vitest";
import { INITIAL_SPACES, MAIN_SPACE, readSpaces, reorderSpace, SPACE_ICON_VALUES, type SpaceState } from "./spaces";
import { migrateLegacyWorkspaces } from "./spaces-migration";

/**
 * 旧版「自研分组」配置到参照实现同构 SpaceState 的迁移。
 *
 * 三种结局：空新配置 + 有旧数据 → 迁移；新配置已有内容 → 不动（避免覆盖用户后来做的改动）；
 * 旧数据坏了 → 不动。
 */

const legacy = (groups: { id: string; name: string; icon?: string }[], assignments = {}, activeId = "primary") =>
	JSON.stringify({ version: 1, groups, assignments, activeId });

describe("工作空间配置迁移", () => {
	it("把自定义分组翻成 spaces，主分组不落进数组", () => {
		const migrated = migrateLegacyWorkspaces(
			legacy([
				{ id: "primary", name: "主空间", icon: "home" },
				{ id: "g1", name: "客户 A", icon: "rocket" },
			]),
			INITIAL_SPACES,
		);

		expect(migrated?.spaces.map((space) => space.name)).toEqual(["客户 A"]);
		expect(migrated?.spaces[0]?.icon).toEqual({ kind: "solar", value: "rocket" });
		expect(migrated?.selected).toBe(MAIN_SPACE);
	});

	it("带类型前缀的归属翻成 projects / conversations 两张表", () => {
		const migrated = migrateLegacyWorkspaces(
			legacy(
				[{ id: "g1", name: "客户 A", icon: "rocket" }],
				{ "project:/work/a": "g1", "session:/p/x.jsonl": "g1", "teamSession:t1": "g1" },
				"g1",
			),
			INITIAL_SPACES,
		);

		expect(migrated?.projects).toEqual({ "/work/a": "g1" });
		expect(migrated?.conversations).toEqual({ "/p/x.jsonl": "g1", t1: "g1" });
		expect(migrated?.selected).toBe("g1");
	});

	it("主分组图标（home）的旧分组按未占用图标处理", () => {
		const migrated = migrateLegacyWorkspaces(
			legacy([
				{ id: "g1", name: "A", icon: "home" },
				{ id: "g2", name: "B", icon: "not-an-icon" },
			]),
			INITIAL_SPACES,
		);

		const icons = migrated?.spaces.map((space) => space.icon) ?? [];
		expect(icons.every((icon) => icon.kind === "solar")).toBe(true);
		// 主空间专用的 home 不会被迁到自定义分组上。
		expect(icons.every((icon) => icon.kind !== "solar" || icon.value !== "home")).toBe(true);
		// 非法图标值不会原样写进配置。
		expect(
			icons.every((icon) => icon.kind !== "solar" || (SPACE_ICON_VALUES as readonly string[]).includes(icon.value)),
		).toBe(true);
	});

	it("新配置已有内容时不动", () => {
		const existing: SpaceState = {
			...INITIAL_SPACES,
			spaces: [{ id: "keep", name: "已存在", icon: { kind: "solar", value: "star" } }],
		};
		expect(migrateLegacyWorkspaces(legacy([{ id: "g1", name: "A", icon: "rocket" }]), existing)).toBeNull();
	});

	it("旧数据损坏或没有可迁移的分组时不动", () => {
		expect(migrateLegacyWorkspaces("{ not json", INITIAL_SPACES)).toBeNull();
		expect(migrateLegacyWorkspaces(null, INITIAL_SPACES)).toBeNull();
		expect(
			migrateLegacyWorkspaces(legacy([{ id: "primary", name: "主空间", icon: "home" }]), INITIAL_SPACES),
		).toBeNull();
	});
});

describe("工作空间排序", () => {
	it("把一项拖到另一格，其余保持相对顺序", () => {
		const state: SpaceState = {
			...INITIAL_SPACES,
			spaces: ["a", "b", "c"].map((id) => ({ id, name: id, icon: { kind: "solar", value: "folder" } })),
		};
		expect(reorderSpace(state, "c", "a").spaces.map((space) => space.id)).toEqual(["c", "a", "b"]);
	});

	it("源或目标不存在时原样返回", () => {
		const state: SpaceState = {
			...INITIAL_SPACES,
			spaces: [{ id: "a", name: "a", icon: { kind: "solar", value: "folder" } }],
		};
		expect(reorderSpace(state, "gone", "a")).toBe(state);
		expect(reorderSpace(state, "a", "gone")).toBe(state);
	});
});

describe("工作空间配置读取", () => {
	it("保留不认识的图标并回退为文件夹，不丢掉整个空间", () => {
		// 空间数据跨安装共享：丢掉会在下次保存时把它从共享存储里删掉。
		const state = readSpaces({
			spaces: [
				{ id: "future", name: "未来版本", icon: { kind: "solar", value: "hologram" } },
				{ id: "named", name: "  " },
			],
			projects: { "/work/a": "future", "/work/b": "named" },
		});

		expect(state.spaces).toEqual([{ id: "future", name: "未来版本", icon: { kind: "solar", value: "folder" } }]);
		expect(state.projects).toEqual({ "/work/a": "future" });
	});

	it("丢弃指向已不存在空间的归属，选中项失效时回到主空间", () => {
		const state = readSpaces({
			spaces: [{ id: "keep", name: "保留", icon: { kind: "solar", value: "star" } }],
			projects: { "/work/a": "keep", "/work/b": "gone" },
			selected: "gone",
		});

		expect(state.projects).toEqual({ "/work/a": "keep" });
		expect(state.selected).toBe(MAIN_SPACE);
	});
});
