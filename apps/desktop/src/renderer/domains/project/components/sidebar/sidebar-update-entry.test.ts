/**
 * 更新入口的位置是一条约定的结构约束：它属于顶栏右侧的 actions 组，排在 Command Menu
 * 入口左边；挂在品牌行（brandTrailing）会把图标挤在字标旁边，看起来像品牌的一部分。
 * Command Menu 入口还要进入 `groupedActions` 与折叠按钮共用玻璃按钮组。这类偏差不会被
 * 类型检查或渲染快照发现，因此用源码断言守住。
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const sidebarRoot = dirname(fileURLToPath(import.meta.url));

function readSidebarFile(relative: string): string {
	return readFileSync(join(sidebarRoot, relative), "utf8");
}

it("更新图标挂在顶栏 actions 组，且 Command Menu 入口进入玻璃按钮组插槽并排在其后", () => {
	const source = readSidebarFile("SidebarTopBar.tsx");

	expect(source).not.toContain("brandTrailing");
	expect(source).toContain('from "./update/SidebarUpdateButton"');
	expect(source).toContain("groupedActions={<SidebarCommandMenuTrigger />}");

	const update = source.indexOf("<SidebarUpdateButton />");
	const commandMenu = source.indexOf("<SidebarCommandMenuTrigger />");
	expect(update).toBeGreaterThan(-1);
	expect(commandMenu).toBeGreaterThan(update);
});

it("只保留 update/SidebarUpdateButton 一份实现", () => {
	expect(existsSync(join(sidebarRoot, "SidebarUpdateButton.tsx"))).toBe(false);
});
