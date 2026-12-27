// @vitest-environment jsdom
import type { DesktopRuntimeConfigurationCatalog } from "@preload/api";
import type { RuntimeConfigurationJsonObject } from "@astravia/runtime-core/configuration";
import { pageHeaderRightSlotAtom } from "@shared/store/atoms";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Provider, createStore, useAtomValue } from "jotai";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import zh from "../../../../shared/i18n/locales/zh/settings.json";
import abilitiesZh from "../../../../shared/i18n/locales/zh/abilities.json";
import { SwarmSettings } from "./SwarmSettings";

const navigate = vi.fn();

function lookup(root: unknown, key: string): string | undefined {
	const path = key.replace(/^common:/, "");
	if (path === "actions.save") return "保存";
	if (path === "actions.cancel") return "取消";
	let node: unknown = root;
	for (const part of path.split(".")) {
		if (typeof node !== "object" || node === null) return undefined;
		node = (node as Record<string, unknown>)[part];
	}
	return typeof node === "string" ? node : undefined;
}

vi.mock("react-i18next", () => ({
	useTranslation: (namespace?: string) => ({
		t: (key: string, options?: { defaultValue?: string }) =>
			(lookup(namespace === "abilities" ? abilitiesZh : zh, key) ??
			String(options?.defaultValue ?? key)).replace(/\{\{(\w+)\}\}/g, (_, name: string) =>
				String((options as Record<string, unknown> | undefined)?.[name] ?? ""),
			),
	}),
}));
vi.mock("./recordSettingsUsage", () => ({ recordSettingsUsage: vi.fn() }));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }));
vi.mock("@domains/agent-swarm/SwarmGuideRow", () => ({ SwarmGuideRow: () => null }));
vi.mock("@shared/components/ModelSelect", () => ({
	useModelOptions: () => ({ options: [], grouped: new Map(), defaultKey: undefined }),
	ModelSelect: () => <div data-testid="model-select" />,
}));
vi.mock("@domains/abilities/components/swarm/SwarmSkillStage", () => ({
	SwarmSkillStage: () => <div data-testid="swarm-skill-stage" />,
}));
vi.mock("@astravia-org/theme-ui/swarm", async (importOriginal) => ({
	...(await importOriginal<typeof import("@astravia-org/theme-ui/swarm")>()),
	SwarmBannerView: () => <div data-testid="swarm-banner" />,
}));

afterEach(() => {
	cleanup();
	navigate.mockClear();
});

const defaultValues: RuntimeConfigurationJsonObject = {
	enabled: true,
	maxActiveWorkers: 5,
	maxWorkersPerSwarm: 16,
	workerDefaultModel: "",
	dangerousCommandFlags: "--dangerously-skip-permissions,--yolo",
	sandboxReadOnlyPaths: "",
};

function installBridge(values: RuntimeConfigurationJsonObject = defaultValues) {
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
	(window as unknown as { astravia: unknown }).astravia = {
		runtimeConfiguration: {
			list: vi.fn(async () => makeCatalog(values)),
			set: async () => makeCatalog(values),
			onChanged: vi.fn(() => () => undefined),
		},
		plugins: { onOcrChanged: vi.fn(() => () => undefined) },
	};
}

function HeaderActionHost(): JSX.Element {
	const action = useAtomValue(pageHeaderRightSlotAtom);
	return <div data-testid="header-action">{action as ReactNode}</div>;
}

function renderPage(): void {
	render(
		<Provider store={createStore()}>
			<SwarmSettings />
			<HeaderActionHost />
		</Provider>,
	);
}

describe("蜂巢模式页头动作", () => {
	it("点击「管理蜂巢」跳到能力页", async () => {
		installBridge();
		renderPage();
		const manage = await screen.findByRole("button", { name: "管理蜂巢" });
		fireEvent.click(manage);
		expect(navigate).toHaveBeenCalledWith({ to: "/abilities" });
	});

	it("点击「新建蜂巢」打开蜂巢技能舞台", async () => {
		installBridge();
		renderPage();
		await screen.findByRole("button", { name: "新建蜂巢" });
		expect(screen.queryByTestId("swarm-skill-stage")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "新建蜂巢" }));
		await waitFor(() => expect(screen.getByTestId("swarm-skill-stage")).toBeTruthy());
	});
});
