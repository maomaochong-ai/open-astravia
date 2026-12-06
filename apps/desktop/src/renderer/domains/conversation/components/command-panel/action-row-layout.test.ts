import { describe, expect, it } from "vitest";
import { INLINE_ACTION_COUNT, splitActionRow } from "./action-row-layout";

function action(id: string, active = false, pinned = false) {
	return { id, active, pinned };
}

describe("splitActionRow", () => {
	it("默认平铺 2 个", () => {
		expect(INLINE_ACTION_COUNT).toBe(2);
	});

	it("平铺上限内全部平铺，没有「更多」", () => {
		for (const count of [0, 1, 2]) {
			const layout = splitActionRow(Array.from({ length: count }, (_, index) => action(`a${index}`)));
			expect(layout.inline).toHaveLength(count);
			expect(layout.overflow).toHaveLength(0);
			expect(layout.hasOverflow).toBe(false);
			expect(layout.hiddenActiveCount).toBe(0);
		}
	});

	// 第 3 个动作（例如插件注册的「制作插件」）一律进「更多」：动作条上只留两颗，
	// 而不是「差一颗就全摊开」——那颗一摊开，条上就不再是固定的两个位置了。
	it("第三个动作进「更多」", () => {
		const layout = splitActionRow([action("plan"), action("goal"), action("plugin")]);
		expect(layout.inline.map(({ id }) => id)).toEqual(["plan", "goal"]);
		expect(layout.overflow.map(({ id }) => id)).toEqual(["plugin"]);
		expect(layout.hasOverflow).toBe(true);
	});

	it("超出平铺上限后，多出的动作全部进「更多」", () => {
		const layout = splitActionRow([action("a"), action("b"), action("c"), action("d"), action("e")]);
		expect(layout.inline.map(({ id }) => id)).toEqual(["a", "b"]);
		expect(layout.overflow.map(({ id }) => id)).toEqual(["c", "d", "e"]);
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

	// 额度被模式开关占满时插件动作先收起，而模式开关本身一颗都不许收：
	// 收起其中一个，用户会以为「开一个就丢一个」。
	it("额度占满后插件动作收起，模式开关不受影响", () => {
		const layout = splitActionRow([action("plan", true, true), action("goal", false, true), action("plugin", true)]);
		expect(layout.inline.map(({ id }) => id)).toEqual(["plan", "goal"]);
		expect(layout.overflow.map(({ id }) => id)).toEqual(["plugin"]);
		expect(layout.hiddenActiveCount).toBe(1);
	});

	// 三个模式开关全开时条上就是三颗：它们并列存在，藏谁都说不通。
	it("三个模式开关同时在场时全部平铺，一个都不收起", () => {
		const layout = splitActionRow([
			action("knowledge", true, true),
			action("plan", false, true),
			action("goal", false, true),
		]);
		expect(layout.inline.map(({ id }) => id)).toEqual(["knowledge", "plan", "goal"]);
		expect(layout.hasOverflow).toBe(false);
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
