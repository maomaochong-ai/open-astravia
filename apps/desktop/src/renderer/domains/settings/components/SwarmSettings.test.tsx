// @vitest-environment jsdom
import type { DesktopRuntimeConfigurationCatalog } from "@preload/api";
import type { RuntimeConfigurationJsonObject } from "@astravia/runtime-core/configuration";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import zh from "../../../../shared/i18n/locales/zh/settings.json";
import { SwarmSettings } from "./SwarmSettings";

function lookup(key: string): string | undefined {
	const path = key.replace(/^common:/, "");
	if (path === "actions.save") return "保存";
	if (path === "actions.cancel") return "取消";
	let node: unknown = zh;
	for (const part of path.split(".")) {
		if (typeof node !== "object" || node === null) return undefined;
		node = (node as Record<string, unknown>)[part];
	}
	return typeof node === "string" ? node : undefined;
}

vi.mock("react-i18next", () => ({
	useTranslation: () => ({
		t: (key: string, options?: { defaultValue?: string }) =>
			(lookup(key) ?? String(options?.defaultValue ?? key)).replace(/\{\{(\w+)\}\}/g, (_, name: string) =>
				String((options as Record<string, unknown> | undefined)?.[name] ?? ""),
			),
	}),
}));
vi.mock("./recordSettingsUsage", () => ({ recordSettingsUsage: vi.fn() }));
vi.mock("./useSettingsPageHeader", () => ({ useSettingsPageHeader: vi.fn() }));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("@domains/agent-swarm/SwarmGuideRow", () => ({ SwarmGuideRow: () => null }));
vi.mock("@shared/components/ModelSelect", () => ({
	useModelOptions: () => ({ options: [], grouped: new Map(), defaultKey: undefined }),
	ModelSelect: () => <div data-testid="model-select" />,
}));
vi.mock("@astravia-org/theme-ui/swarm", async (importOriginal) => ({
	...(await importOriginal<typeof import("@astravia-org/theme-ui/swarm")>()),
	SwarmBannerView: () => <div data-testid="swarm-banner" />,
}));

afterEach(cleanup);

const defaultValues: RuntimeConfigurationJsonObject = {
	enabled: true,
	maxActiveWorkers: 5,
	maxWorkersPerSwarm: 16,
	workerDefaultModel: "",
	dangerousCommandFlags: "--dangerously-skip-permissions,--yolo",
	sandboxReadOnlyPaths: "",
};

function installBridge(values: RuntimeConfigurationJsonObject = defaultValues) {
	const saved: Array<[string, RuntimeConfigurationJsonObject]> = [];
	const entry: DesktopRuntimeConfigurationCatalog["entries"][number] = {
		configurationId: "astravia.swarm",
		definitionRevisionId: "definition-swarm",
		definitionSourceId: "desktop-builtins",
		schemaVersion: 1,
		apply: "next-turn",
		descriptor: { title: "蜂巢模式", schema: { type: "object", properties: {} } },
		defaultValue: defaultValues,
		value: values,
		redactedPaths: [],
		appliedLayerIds: [],
		diagnostics: [],
		consumers: [],
	};
	const makeCatalog = (next: RuntimeConfigurationJsonObject): DesktopRuntimeConfigurationCatalog => ({
		snapshotId: "snapshot-swarm",
		definitionVersion: 1,
		entries: [{ ...entry, value: next }],
	});
	let current = values;
	(window as unknown as { astravia: unknown }).astravia = {
		runtimeConfiguration: {
			list: vi.fn(async () => makeCatalog(current)),
			set: async (id: string, patch: RuntimeConfigurationJsonObject) => {
				saved.push([id, patch]);
				current = { ...current, ...patch };
				return makeCatalog(current);
			},
			onChanged: vi.fn(() => () => undefined),
		},
		plugins: { onOcrProvidersChanged: vi.fn(() => () => undefined) },
	};
	return { saved };
}

describe("蜂巢模式页", () => {
	it("renders the banner, switch and every swarm setting from the runtime configuration", async () => {
		installBridge();
		render(<SwarmSettings />);
		expect(await screen.findByText("开启蜂巢模式")).toBeTruthy();
		expect(screen.getByTestId("swarm-banner")).toBeTruthy();
		expect(screen.getByText("工蜂默认模型")).toBeTruthy();
		expect(screen.getByText("同时工作上限")).toBeTruthy();
		expect(screen.getByText("单个蜂群工蜂总数")).toBeTruthy();
		expect(screen.getByText("危险参数")).toBeTruthy();
		expect(screen.getByText("沙箱内可读")).toBeTruthy();
	});

	it("toggles swarm mode and saves a sandbox read-only path into the runtime configuration", async () => {
		const { saved } = installBridge();
		render(<SwarmSettings />);
		const toggle = await screen.findByRole("switch", { name: "开启蜂巢模式" });
		fireEvent.click(toggle);
		await waitFor(() => expect(saved).toContainEqual(["astravia.swarm", { enabled: false }]));
		fireEvent.click(toggle);
		await waitFor(() => expect(saved).toContainEqual(["astravia.swarm", { enabled: true }]));

		fireEvent.click(await screen.findByRole("button", { name: "添加沙箱内可读路径" }));
		const input = document.querySelector<HTMLInputElement>('input[placeholder="~/.config/某个工具"]');
		expect(input).toBeTruthy();
		fireEvent.change(input as HTMLInputElement, { target: { value: "/data/shared" } });
		fireEvent.submit((input as HTMLInputElement).closest("form") as HTMLFormElement);
		await waitFor(() =>
			expect(saved).toContainEqual(["astravia.swarm", { sandboxReadOnlyPaths: "/data/shared" }]),
		);
	});

	it("accepts a large total-worker limit instead of clamping it to 64", async () => {
		const { saved } = installBridge();
		render(<SwarmSettings />);
		const input = (await screen.findByLabelText("单个蜂群工蜂总数")) as HTMLInputElement;
		fireEvent.focus(input);
		fireEvent.change(input, { target: { value: "120000" } });
		fireEvent.keyDown(input, { key: "Enter" });
		await waitFor(() =>
			expect(saved).toContainEqual(["astravia.swarm", { maxWorkersPerSwarm: 120000 }]),
		);
		expect(input.value).toBe("120000");
	});

	it("rejects an invalid sandbox path without saving", async () => {
		const { saved } = installBridge();
		render(<SwarmSettings />);
		fireEvent.click(await screen.findByRole("button", { name: "添加沙箱内可读路径" }));
		const input = document.querySelector<HTMLInputElement>('input[placeholder="~/.config/某个工具"]');
		fireEvent.change(input as HTMLInputElement, { target: { value: "relative/path" } });
		fireEvent.submit((input as HTMLInputElement).closest("form") as HTMLFormElement);
		expect(await screen.findByText("要填绝对路径，或以 ~/ 开头。")).toBeTruthy();
		expect(saved).toEqual([]);
	});
});
