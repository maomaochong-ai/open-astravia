/**
 * 交互模式的挖孔协议：`interaction-config.hideCutout` → 引擎藏设计稿的挖孔，并回报
 * 「设计自己画了状态栏」（`status-bar-kind`）。
 *
 * 为什么要这条链路：手机外壳自带灵动岛。设计稿里那份状态栏也画了挖孔时，屏幕上会同时
 * 出现两个；但设计手写的状态栏（一张带灵动岛的图）拆不开，只能反过来让外壳让位。
 * 两边都要能选，所以必须由页面探测后告诉宿主。
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { hasCustomStatusBar } from "../engine/src/status-bar-probe";

const pluginRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

describe("hasCustomStatusBar", () => {
	beforeEach(() => {
		document.body.innerHTML = "";
	});

	it("设计里自己写了一行 StatusBar 组件时认出来", () => {
		document.body.innerHTML = '<div data-astravia-design-source="components/StatusBar.tsx:5"><span>9:41</span></div>';
		expect(hasCustomStatusBar()).toBe(true);
	});

	it("引擎自带的预设不算：它不在设计源码里，没有源码标记", () => {
		document.body.innerHTML = '<div data-astravia-design-status-bar="island"><span>9:41</span></div>';
		expect(hasCustomStatusBar()).toBe(false);
	});

	it("名字大小写不敏感（statusbar / StatusBar 都算）", () => {
		document.body.innerHTML = '<div data-astravia-design-source="screens/statusbar.tsx:3"></div>';
		expect(hasCustomStatusBar()).toBe(true);
	});

	it("普通组件不会被误判", () => {
		document.body.innerHTML = '<div data-astravia-design-source="components/NavBar.tsx:12"></div>';
		expect(hasCustomStatusBar()).toBe(false);
	});
});

describe("协议与样式的接线", () => {
	const bridge = readFileSync(join(pluginRoot, "engine/src/bridge.ts"), "utf8");
	const styles = readFileSync(join(pluginRoot, "engine/src/styles.css"), "utf8");
	const vite = readFileSync(join(pluginRoot, "engine/vite.config.mjs"), "utf8");

	it("引擎处理 interaction-config 的 hideCutout 并回报 status-bar-kind", () => {
		expect(bridge).toContain('case "interaction-config"');
		expect(bridge).toContain("data-astravia-design-hide-cutout");
		expect(bridge).toContain('type: "status-bar-kind"');
	});

	it("缺省不藏挖孔：只有外壳要藏时才加属性", () => {
		// 属性是「外壳自带挖孔」时才加，其余情况一律 removeAttribute。
		expect(bridge).toContain('removeAttribute("data-astravia-design-hide-cutout")');
	});

	it("藏的是设计稿的挖孔，不是整条状态栏", () => {
		expect(styles).toContain("html[data-astravia-design-hide-cutout] [data-astravia-design-cutout]");
		expect(styles).toContain("visibility: hidden");
	});

	it("@astravia/ios 指向引擎自带的预设（设计稿 import 即用）", () => {
		expect(vite).toContain('"@astravia/ios": resolve(engineRoot, "src/ios/StatusBar.tsx")');
	});
});
