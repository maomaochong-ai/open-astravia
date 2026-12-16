// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RuntimeConfigurationJsonObject } from "@astravia/runtime-core/configuration";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DesktopRuntimeConfigurationCatalog } from "@preload/api";
import zh from "../../../../shared/i18n/locales/zh/settings.json";
import { ExperimentalSettings } from "./ExperimentalSettings";

function lookup(key: string): string | undefined {
	let node: unknown = zh;
	for (const part of key.split(".")) {
		if (typeof node !== "object" || node === null) return undefined;
		node = (node as Record<string, unknown>)[part];
	}
	return typeof node === "string" ? node : undefined;
}

vi.mock("react-i18next", () => ({
	useTranslation: () => ({
		t: (key: string, options?: { defaultValue?: string }) => lookup(key) ?? options?.defaultValue ?? key,
	}),
}));
vi.mock("./recordSettingsUsage", () => ({ recordSettingsUsage: vi.fn() }));
vi.mock("./useSettingsPageHeader", () => ({ useSettingsPageHeader: vi.fn() }));

afterEach(cleanup);

function catalog(value: RuntimeConfigurationJsonObject): DesktopRuntimeConfigurationCatalog {
	return {
		snapshotId: "snapshot-experimental",
		definitionVersion: 1,
		entries: [
			{
				configurationId: "coding.experimental",
				definitionRevisionId: "definition-experimental",
				definitionSourceId: "desktop-builtins",
				schemaVersion: 1,
				apply: "next-turn",
				descriptor: {
					title: "Experimental features",
					schema: {
						type: "object",
						properties: { codemode: { type: "enum", enum: ["off", "auto", "prefer", "only"] } },
					},
					presentation: { group: "experimental", order: ["codemode"] },
				},
				defaultValue: { codemode: "off" },
				value,
				redactedPaths: [],
				appliedLayerIds: [],
				diagnostics: [],
				consumers: [{ kind: "runtime", id: "codemode", support: "native" }],
			},
		],
	};
}

function installBridge(initial: RuntimeConfigurationJsonObject) {
	const saved: Array<[string, RuntimeConfigurationJsonObject]> = [];
	(window as unknown as { astravia: unknown }).astravia = {
		runtimeConfiguration: {
			list: vi.fn(async () => catalog(initial)),
			set: async (id: string, patch: RuntimeConfigurationJsonObject) => {
				saved.push([id, patch]);
				return catalog(patch);
			},
			onChanged: vi.fn(() => () => undefined),
		},
		plugins: { onOcrProvidersChanged: vi.fn(() => () => undefined) },
	};
	return saved;
}

describe("实验性功能页的 Codemode 分区", () => {
	it("页面上只有一行调用档位，显示当前档位；档位与讲解都在舞台里", async () => {
		installBridge({ codemode: "auto" });
		render(<ExperimentalSettings />);

		const trigger = await screen.findByRole("button", { name: "调用档位: 按需" });
		expect(screen.queryByRole("radiogroup")).toBeNull();

		await userEvent.click(trigger);
		const stage = screen.getByRole("dialog");
		const radios = within(within(stage).getByRole("radiogroup", { name: "调用档位" })).getAllByRole("radio");
		expect(radios.map((radio) => radio.textContent)).toEqual([
			expect.stringContaining("关闭"),
			expect.stringContaining("按需"),
			expect.stringContaining("优先"),
			expect.stringContaining("仅脚本"),
		]);
		expect(radios.map((radio) => radio.getAttribute("aria-checked"))).toEqual(["false", "true", "false", "false"]);
		expect(within(stage).getByText(/只有脚本的返回结果会回到对话里/)).toBeTruthy();
		expect(within(stage).getByText("好处")).toBeTruthy();
		expect(within(stage).getByText("代价")).toBeTruthy();
		expect(within(stage).getByText(/下一轮开始生效/)).toBeTruthy();
	});

	it("在舞台里选择档位后保存并显示为选中，Codemode 不会再被通用分区渲染一遍", async () => {
		const saved = installBridge({ codemode: "off" });
		render(<ExperimentalSettings />);

		await userEvent.click(await screen.findByRole("button", { name: "调用档位: 关闭" }));
		await userEvent.click(within(screen.getByRole("dialog")).getByRole("radio", { name: /优先/ }));

		await waitFor(() => expect(saved).toEqual([["coding.experimental", { codemode: "prefer" }]]));
		const stage = screen.getByRole("dialog");
		expect(within(stage).getByRole("radio", { name: /优先/ }).getAttribute("aria-checked")).toBe("true");
		expect(within(stage).getByRole("radio", { name: /关闭/ }).getAttribute("aria-checked")).toBe("false");
		expect(screen.queryByRole("combobox")).toBeNull();
		// One Codemode group on the page; the stage title is the other heading.
		const pageHeadings = screen.getAllByText("Codemode", { selector: "h2" }).filter((heading) => !stage.contains(heading));
		expect(pageHeadings).toHaveLength(1);
		expect(within(stage).getByText("实验功能")).toBeTruthy();
	});
});
