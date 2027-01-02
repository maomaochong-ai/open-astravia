// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from "vitest";
import {
	DEFAULT_ORNAMENT_ID,
	getStoredOrnamentId,
	isOrnamentId,
	ORNAMENT_BEFORE_WINTER_KEY,
	ORNAMENT_CATALOG,
	ORNAMENT_STORAGE_KEY,
	setStoredOrnamentId,
	syncWinterOrnament,
	WINTER_ORNAMENT_APPLIED_KEY,
} from "./ornament";

beforeEach(() => {
	window.localStorage.clear();
});

describe("新会话页装饰件", () => {
	it("未选择和存储脏值时使用默认装饰件", () => {
		expect(getStoredOrnamentId()).toBe(DEFAULT_ORNAMENT_ID);

		window.localStorage.setItem(ORNAMENT_STORAGE_KEY, "not-an-ornament");

		expect(isOrnamentId("not-an-ornament")).toBe(false);
		expect(getStoredOrnamentId()).toBe(DEFAULT_ORNAMENT_ID);
	});

	it("从未选过装饰件的用户默认挂经典 MaoMao", () => {
		expect(getStoredOrnamentId()).toBe("maomao");
	});

	it("早期版本存成 vivi 的用户按经典 MaoMao 读取", () => {
		window.localStorage.setItem(ORNAMENT_STORAGE_KEY, "vivi");

		expect(getStoredOrnamentId()).toBe("maomao");
	});

	it.each(["blaze", "torch", "orbit", "hand", "well"])(
		"此前选了已移除的「%s」的用户回落到默认经典 MaoMao",
		(removed) => {
			window.localStorage.setItem(ORNAMENT_STORAGE_KEY, removed);

			expect(getStoredOrnamentId()).toBe("maomao");
		},
	);

	it("设置页预览使用各造型自己的素材：冬季是戴圣诞帽的毛毛虫", () => {
		const previewOf = (id: string) => ORNAMENT_CATALOG.find((entry) => entry.id === id)?.preview;

		expect(previewOf("maomao")).toBe("./new-session/maomao.webp");
		expect(previewOf("maomao-winter")).toBe("./new-session/maomao-winter.webp");
	});

	it.each(ORNAMENT_CATALOG)("保存并读回 $id", ({ id }) => {
		setStoredOrnamentId(id);

		expect(getStoredOrnamentId()).toBe(id);
	});
});

describe("2026 冬季自动换装", () => {
	const lastWinterDay = new Date(2027, 1, 3, 23, 59, 59);
	const springStart = new Date(2027, 1, 4);

	it.each([null, "none", "maomao", "vivi", "mario", "demo/hat"])("原先是「%s」时换成冬季 MaoMao", (stored) => {
		if (stored !== null) window.localStorage.setItem(ORNAMENT_STORAGE_KEY, stored);

		syncWinterOrnament(lastWinterDay);

		expect(getStoredOrnamentId()).toBe("maomao-winter");
		expect(window.localStorage.getItem(WINTER_ORNAMENT_APPLIED_KEY)).toBe("1");
	});

	it.each(["none", "maomao-winter"] as const)("原先是「%s」的用户换掉后，再次启动不会改回来", (initial) => {
		setStoredOrnamentId(initial);
		syncWinterOrnament(lastWinterDay);

		setStoredOrnamentId("mario");
		syncWinterOrnament(lastWinterDay);

		expect(getStoredOrnamentId()).toBe("mario");
	});

	it("立春起首次启动不再自动更换", () => {
		setStoredOrnamentId("maomao");

		syncWinterOrnament(springStart);

		expect(getStoredOrnamentId()).toBe("maomao");
		expect(window.localStorage.getItem(WINTER_ORNAMENT_APPLIED_KEY)).toBeNull();
	});

	it.each([
		[null, "maomao"],
		["none", "none"],
		["maomao", "maomao"],
		["vivi", "maomao"],
		["mario", "mario"],
		["demo/hat", "demo/hat"],
	])("到期后把没动过的用户从冬季 MaoMao 恢复原样：%s → %s", (stored, restored) => {
		if (stored !== null) window.localStorage.setItem(ORNAMENT_STORAGE_KEY, stored);
		syncWinterOrnament(lastWinterDay);

		syncWinterOrnament(springStart);

		expect(getStoredOrnamentId()).toBe(restored);
		expect(window.localStorage.getItem(ORNAMENT_BEFORE_WINTER_KEY)).toBeNull();
	});

	it.each(["none", "maomao-winter"] as const)("自动换装后用户主动选了「%s」，到期后保留", (chosen) => {
		setStoredOrnamentId("mario");
		syncWinterOrnament(lastWinterDay);
		setStoredOrnamentId(chosen);

		syncWinterOrnament(springStart);

		expect(getStoredOrnamentId()).toBe(chosen);
	});

	it("原本就用冬季 MaoMao 的用户到期后保留", () => {
		setStoredOrnamentId("maomao-winter");
		syncWinterOrnament(lastWinterDay);

		syncWinterOrnament(springStart);

		expect(getStoredOrnamentId()).toBe("maomao-winter");
	});

	it("恢复之后用户再选冬季 MaoMao，不会又被换掉", () => {
		syncWinterOrnament(lastWinterDay);
		syncWinterOrnament(springStart);
		setStoredOrnamentId("maomao-winter");

		syncWinterOrnament(springStart);

		expect(getStoredOrnamentId()).toBe("maomao-winter");
	});
});
