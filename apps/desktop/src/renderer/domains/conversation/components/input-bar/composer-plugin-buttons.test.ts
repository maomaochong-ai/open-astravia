import type { RegisteredComposerButton } from "@shared/store/plugin-atoms";
import { describe, expect, it, vi } from "vitest";
import { resolveComposerButtons } from "./composer-plugin-buttons";

function button(overrides: Partial<RegisteredComposerButton> = {}): RegisteredComposerButton {
	return {
		pluginId: "demo",
		buttonId: "demo:polish",
		label: "润色",
		disabled: false,
		scope_use: ["project"],
		onClick: vi.fn(),
		...overrides,
	};
}

describe("resolveComposerButtons", () => {
	it("只在声明过的场景出现：没写 scope_use 的按钮在任何场景都不显示", () => {
		const nowhere = button({ scope_use: undefined });
		const project = button();

		expect(
			resolveComposerButtons([nowhere, project], { scenario: "project", isolatedOffPluginIds: new Set() }),
		).toEqual([project]);
		expect(resolveComposerButtons([project], { scenario: "conversation", isolatedOffPluginIds: new Set() })).toEqual(
			[],
		);
	});

	it("场景未知（还没解析出来）时按单专家会话处理，按钮照常出现", () => {
		// 新会话页没有会话快照，scenario 是 null；输入栏在，魔杖按钮就该在。
		const conversation = button({ scope_use: ["conversation"] });
		const cliOnly = button({ scope_use: ["cli"] });

		expect(
			resolveComposerButtons([conversation, cliOnly], { scenario: undefined, isolatedOffPluginIds: new Set() }),
		).toEqual([conversation]);
	});

	it("hardIsolation 插件未激活时隐藏它的按钮", () => {
		const own = button();
		const isolated = button({ pluginId: "isolated", buttonId: "isolated:run" });

		expect(
			resolveComposerButtons([own, isolated], {
				scenario: "project",
				isolatedOffPluginIds: new Set(["isolated"]),
			}),
		).toEqual([own]);
	});
});
