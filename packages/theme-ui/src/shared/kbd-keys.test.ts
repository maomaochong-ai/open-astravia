import { describe, expect, it } from "vitest";
import { describeKbdKeys, resolveKbdKey, resolveKbdKeys, splitKbdKeys } from "./kbd-keys";

/**
 * 键帽把 "mod+shift+k" 这类串解析成各平台的显示文案。
 * 两条硬约束：`mod` 跟平台走（mac 是 ⌘、windows 是 Ctrl），未知 token 原样返回（不能静默吞键）。
 */
describe("键位解析", () => {
	it("mod 跟平台走，ctrl 始终是物理 Control 键", () => {
		expect(resolveKbdKeys("mod+t", "mac")).toEqual(["⌘", "T"]);
		expect(resolveKbdKeys("mod+t", "windows")).toEqual(["Ctrl", "T"]);
		expect(resolveKbdKey("ctrl", "mac")).toBe("⌃");
		expect(resolveKbdKey("ctrl", "linux")).toBe("Ctrl");
	});

	it("功能键与修饰键按平台给符号或单词", () => {
		expect(resolveKbdKeys("esc", "mac")).toEqual(["⎋"]);
		expect(resolveKbdKeys("esc", "windows")).toEqual(["Esc"]);
		expect(resolveKbdKey("arrowdown", "windows")).toBe("↓");
	});

	it("未知 token 原样返回，不吞按键", () => {
		expect(resolveKbdKey("hyper", "windows")).toBe("hyper");
		expect(resolveKbdKey("f13", "mac")).toBe("f13");
	});

	it("分系统对象按平台取值", () => {
		expect(resolveKbdKey({ mac: "⌃", windows: "Ctrl" }, "mac")).toBe("⌃");
		expect(resolveKbdKey({ mac: "⌃", windows: "Ctrl" }, "windows")).toBe("Ctrl");
	});

	it("拆分保留顺序，空段被丢弃", () => {
		expect(splitKbdKeys("mod + shift + k")).toEqual(["mod", "shift", "k"]);
		expect(splitKbdKeys("")).toEqual([]);
	});

	it("读屏文案展开成单词而不是符号", () => {
		expect(describeKbdKeys("mod+enter", "mac")).toBe("Command Return");
		// 读屏表把 enter / return 一并读作 "Return"（键盘印字就是这么写的）。
		expect(describeKbdKeys("mod+enter", "windows")).toBe("Control Return");
	});
});
