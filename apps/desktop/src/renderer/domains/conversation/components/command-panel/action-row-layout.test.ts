import { describe, expect, it } from "vitest";
import { INLINE_ACTION_COUNT, splitActionRow } from "./action-row-layout";

function action(id: string, active = false, pinned = false) {
	return { id, active, pinned };
}

describe("splitActionRow", () => {
	it("默认平铺 2 个", () => {
		expect(INLINE_ACTION_COUNT).toBe(2);
	});

	it("平铺上限内（含多放一颗）全部平铺，没有「更多」", () => {
		for (const count of [0, 1, 2, 3]) {
			const layout = splitActionRow(Array.from({ length: count }, (_, index) => action(`a${index}`)));
			expect(layout.inline).toHaveLength(count);
			expect(layout.overflow).toHaveLength(0);
			expect(layout.hasOverflow).toBe(false);
			expect(layout.hiddenActiveCount).toBe(0);
		}
	});

	// 知识检索 / 计划模式 / 目标模式是三个并列的内置动作。若 3 个就收起，打开其中一个会把
	// 另一个挤进「更多」，用户看到的是「开一个丢一个」。
	it("三个内置动作同时在场时全部平铺，一个都不收起", () => {
		const layout = splitActionRow([action("knowledge", true), action("plan"), action("goal")]);
		expect(layout.inline.map(({ id }) => id)).toEqual(["knowledge", "plan", "goal"]);
		expect(layout.hasOverflow).toBe(false);
	});

	it("超过「平铺上限 + 一颗」后，多出的动作进「更多」", () => {
		const layout = splitActionRow([action("a"), action("b"), action("c"), action("d"), action("e")]);
		expect(layout.inline.map(({ id }) => id)).toEqual(["a", "b", "c"]);
		expect(layout.overflow.map(({ id }) => id)).toEqual(["d", "e"]);
		expect(layout.hasOverflow).toBe(true);
	});

	// 模式开关先占位：插件动作再多，也不会把某个模式开关挤出动作条。
	it("模式开关永远平铺，溢出的额度由插件动作承担", () => {
		const layout = splitActionRow([
			action("knowledge", false, true),
			action("plan", false, true),
			action("goal", false, true),
			action("plugin-a"),
			action("plugin-b"),
		]);
		expect(layout.inline.map(({ id }) => id)).toEqual(["knowledge", "plan", "goal"]);
		expect(layout.overflow.map(({ id }) => id)).toEqual(["plugin-a", "plugin-b"]);
		expect(layout.hasOverflow).toBe(true);
	});

	// 收起不等于关掉：菜单里的动作仍生效，触发钮要能看出「里面还有开着的」。
	it("统计收起的动作里已激活的数量", () => {
		const layout = splitActionRow([action("a"), action("b"), action("c"), action("d", true), action("e", true)]);
		expect(layout.hiddenActiveCount).toBe(2);
	});

	it("平铺区的激活状态不计入隐藏数量", () => {
		const layout = splitActionRow([action("a", true), action("b", true), action("c"), action("d")]);
		expect(layout.hiddenActiveCount).toBe(0);
	});
});
