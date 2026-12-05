import { describe, expect, it } from "vitest";
import { createPluginRuntimeShared, pluginSharedModules } from "./plugin-shared-modules";

/**
 * 共享模块的**键就是包名**，而包名改过一次（`@astravia/ui` → `@astravia-org/ui`）。
 *
 * 市场上已发布的插件在自己的 remoteEntry 里声明的仍是旧名：宿主只提供新名时，它们在共享域
 * 里落空、退回各自打包的那一份，于是宿主与插件各持一份组件实例——样式与状态都会出问题，
 * 而且不报错。重建全部既有插件不现实，所以两个名字必须同时在位。
 */
describe("plugin shared modules", () => {
	it("serves the design system under both its current and legacy package name", () => {
		expect(pluginSharedModules["@astravia-org/ui"].module).toBe(pluginSharedModules["@astravia/ui"].module);
	});

	it("serves the host component surface under both names too", () => {
		expect(pluginSharedModules["@astravia-org/theme-ui/plugin-ui"].module).toBe(
			pluginSharedModules["@astravia/theme-ui/plugin-ui"].module,
		);
	});

	it("exposes every registered name to the federation share scope", () => {
		const shared = createPluginRuntimeShared();

		for (const name of Object.keys(pluginSharedModules)) {
			expect(Object.keys(shared)).toContain(name);
		}
		// 共享条目的类型是联合体；取到的这一支带 lib()，它返回的实例必须与新名同一份。
		const legacy = shared["@astravia/ui"];
		const resolve = (Array.isArray(legacy) ? legacy[0] : legacy) as { lib?: () => unknown } | undefined;
		expect(resolve?.lib?.()).toBe(pluginSharedModules["@astravia-org/ui"].module);
	});
});

/**
 * 0.6.10 的回归点：插件用到的宿主控件必须在清单里，否则插件在加载阶段就报错退出，
 * 整个面板（当时是 Git）跟着消失，而且只在打包产物里复现。这条用例直接对着**真实导出**
 * 断言，任何一边加东西忘了同步另一边都会在这里失败。
 */
describe("host component surface offered to plugins", () => {
	const designSystem = pluginSharedModules["@astravia-org/ui"].module as Record<string, unknown>;
	const hostComponents = pluginSharedModules["@astravia-org/theme-ui/plugin-ui"].module as Record<string, unknown>;

	it("keeps the runtime and the build-time share lists in step", async () => {
		// 0.6.10 的真实回归是「构建时声明了共享、运行时没提供」（或反过来），插件加载即失败。
		// 两份清单各自维护在 plugin-vite（构建期）与 plugin-shared-modules（运行期），这里直接比键。
		const vite = await import("../../../../../../../packages/plugins/plugin-vite/src/index.ts");
		const built = vite.createAstraviaPluginFederationConfig({
			name: "contract-probe",
			hostUi: true,
			hostThemeUi: true,
		});
		const builtShared = Object.keys((built.shared ?? {}) as Record<string, unknown>);
		for (const name of builtShared) {
			expect(Object.keys(pluginSharedModules), `运行期缺少共享模块 ${name}`).toContain(name);
		}
	});

	it("offers the controls plugins are told to reuse instead of redrawing", () => {
		// 这几个是插件最容易自绘重造、也最容易因为缺失而加载失败的宿主控件。
		for (const name of [
			"Button",
			"ButtonGroup",
			"ButtonGroupItem",
			"Select",
			"Switch",
			"Stepper",
			"ColorSwatchPicker",
		]) {
			expect(designSystem[name], `缺少宿主控件 ${name}`).toBeDefined();
		}
		for (const name of ["Kbd", "MotionSelect", "SegmentedControl", "SettingSection", "SettingRow"]) {
			expect(hostComponents[name], `缺少插件 UI 控件 ${name}`).toBeDefined();
		}
	});
});
