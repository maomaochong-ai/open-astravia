// @vitest-environment jsdom
import type { DesktopRuntimeConfigurationCatalog } from "@preload/api";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RuntimeConfigurationJsonObject } from "@astravia/runtime-core/configuration";
import { afterEach, describe, expect, it, vi } from "vitest";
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

function installBridge(entries: DesktopRuntimeConfigurationCatalog["entries"], { manualList = false } = {}) {
	const saved: Array<[string, RuntimeConfigurationJsonObject]> = [];
	const makeCatalog = (nextEntries: DesktopRuntimeConfigurationCatalog["entries"]): DesktopRuntimeConfigurationCatalog => ({
		snapshotId: "snapshot-experimental",
		definitionVersion: 1,
		entries: nextEntries,
	});
	let resolveList: ((catalog: DesktopRuntimeConfigurationCatalog) => void) | undefined;
	(window as unknown as { astravia: unknown }).astravia = {
		runtimeConfiguration: {
			list: manualList
				? vi.fn(() => new Promise<DesktopRuntimeConfigurationCatalog>((resolve) => (resolveList = resolve)))
				: vi.fn(async () => makeCatalog(entries)),
			set: async (id: string, patch: RuntimeConfigurationJsonObject) => {
				saved.push([id, patch]);
				return makeCatalog(entries.map((entry) => (entry.configurationId === id ? { ...entry, value: patch } : entry)));
			},
			onChanged: vi.fn(() => () => undefined),
		},
		plugins: { onOcrProvidersChanged: vi.fn(() => () => undefined) },
	};
	return {
		saved,
		resolveList: () => resolveList?.(makeCatalog(entries)),
	};
}

describe("实验性功能页", () => {
	it("没有实验性运行时配置时为空，不渲染 Codemode 分区", async () => {
		const bridge = installBridge([
			{
				configurationId: "coding.experimental",
				definitionRevisionId: "definition-codemode",
				definitionSourceId: "desktop-builtins",
				schemaVersion: 1,
				apply: "next-turn",
				descriptor: {
					title: "Codemode",
					schema: {
						type: "object",
						properties: { codemode: { type: "enum", enum: ["off", "auto", "prefer"] } },
					},
					presentation: { group: "enhancements", order: ["codemode"] },
				},
				defaultValue: { codemode: "off" },
				value: { codemode: "auto" },
				redactedPaths: [],
				appliedLayerIds: [],
				diagnostics: [],
				consumers: [{ kind: "runtime", id: "codemode", support: "native" }],
			},
		], { manualList: true });

		render(<ExperimentalSettings />);
		await act(async () => {
			bridge.resolveList();
			await Promise.resolve();
		});
		expect(screen.queryByText("Codemode")).toBeNull();
		expect(screen.queryByRole("button")).toBeNull();
	});

	it("存在 presentation.group === experimental 的配置时按通用分区渲染并保存", async () => {
		const { saved } = installBridge([
			{
				configurationId: "coding.futureExperiment",
				definitionRevisionId: "definition-future",
				definitionSourceId: "desktop-builtins",
				schemaVersion: 1,
				apply: "next-turn",
				descriptor: {
					title: "Future experiment",
					schema: { type: "object", properties: { previewFlag: { type: "boolean" } } },
					presentation: { group: "experimental", order: ["previewFlag"] },
				},
				defaultValue: { previewFlag: false },
				value: { previewFlag: false },
				redactedPaths: [],
				appliedLayerIds: [],
				diagnostics: [],
				consumers: [],
			},
		]);

		render(<ExperimentalSettings />);
		const toggle = await screen.findByRole("switch", { name: "previewFlag" });
		await userEvent.click(toggle);
		await waitFor(() => expect(saved).toEqual([["coding.futureExperiment", { previewFlag: true }]]));
	});
});
