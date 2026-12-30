// @vitest-environment jsdom
import type { InstalledPlugin, LanguageState } from "@preload/api";
import { initI18n } from "@shared/i18n";
import { toastsAtom } from "@shared/store/toast-atoms";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getDefaultStore } from "jotai";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { McpSettingsModel } from "../../settings/components/useMcpSettingsModel";
import { useAbilityActions } from "../hooks/useAbilityActions";
import { useAbilityBatchUpdate } from "../hooks/useAbilityBatchUpdate";
import type { AbilityItem } from "../types";
import { AbilityUpdatesStage } from "./AbilityUpdatesStage";

const ORIGIN = { kind: "github-marketplace", sourceId: "official" } as const;

function ability(type: "skill" | "plugin" | "mcp", slug: string, extra: object = {}): AbilityItem {
	return {
		id: `github:official:${type}:${slug}`,
		type,
		slug,
		title: slug,
		version: "2.0.0",
		localVersion: "1.0.0",
		installed: true,
		readonly: false,
		needsUpdate: true,
		origin: ORIGIN,
		...(type === "plugin" ? { permissions: ["storage.read"], commands: [], grantedPermissions: ["storage.read"] } : {}),
		...extra,
	} as unknown as AbilityItem;
}

const notes = ability("skill", "notes");
const charts = ability("plugin", "charts", {
	market: { config: { permissions: ["storage.read", "network.fetch"], commands: [] } },
});
const mail = ability("mcp", "mail", {
	serverName: "mail",
	preset: { id: "mail", name: "mail", config: {}, secrets: [{ envKey: "TOKEN", required: true }] },
});

/** 每次安装的落地方式；缺省立刻成功。 */
let installs: Map<string, () => Promise<void>>;
let installed: string[];

beforeEach(() => {
	installs = new Map();
	installed = [];
	getDefaultStore().set(toastsAtom, []);
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe(): void {}
			unobserve(): void {}
			disconnect(): void {}
		},
	);
	Object.assign(window, {
		astravia: {
			i18n: {
				initialState: { preference: "zh", language: "zh" } satisfies LanguageState,
				initialLanguage: "zh",
				onLanguageChanged: () => () => undefined,
			},
			abilities: {
				installOpenAbility: async (_type: string, slug: string) => {
					await installs.get(slug)?.();
					installed.push(slug);
				},
			},
			plugins: {
				listAll: async () => [
					{
						id: "charts",
						enabled: true,
						permissions: ["storage.read", "network.fetch"],
						grantedPermissions: ["storage.read"],
						declaredCommands: [],
						grantedCommandNames: [],
					} as unknown as InstalledPlugin,
				],
			},
		},
	});
	initI18n();
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

function Harness({ initial }: { initial: AbilityItem[] }): JSX.Element {
	const [items] = useState(initial);
	const actions = useAbilityActions({ mcp: {} as McpSettingsModel, refresh: () => undefined });
	const model = useAbilityBatchUpdate(items, actions);
	return (
		<>
			<button type="button" onClick={model.show}>
				打开
			</button>
			{model.open ? <AbilityUpdatesStage model={model} /> : null}
			<output>{actions.permissionPromptSlug}</output>
			<button type="button" onClick={() => model.markSetupApplied(charts.id)}>
				权限已确认
			</button>
		</>
	);
}

const row = (name: string) => within(screen.getByTitle(name).closest("li") as HTMLElement);

it("lists what will change before anything is installed", async () => {
	render(<Harness initial={[notes, charts, mail, ability("skill", "fresh", { needsUpdate: false })]} />);
	await userEvent.click(screen.getByText("打开"));

	expect(screen.getAllByRole("listitem")).toHaveLength(3);
	expect(row("notes").getByText("1.0.0 → 2.0.0")).toBeTruthy();
	expect(row("charts").getByText(/^新增权限：/)).toBeTruthy();
	expect(row("mail").getByText("需要重新填写配置或登录")).toBeTruthy();
	expect(installed).toEqual([]);

	await userEvent.click(screen.getByRole("button", { name: "取消" }));
	expect(screen.queryByRole("dialog")).toBeNull();
	expect(installed).toEqual([]);
});

it("updates one after another, carries on past a failure, and sums up what is left", async () => {
	let finishNotes = (): void => undefined;
	installs.set("notes", () => new Promise((resolve) => {
		finishNotes = resolve;
	}));
	installs.set("broken", async () => {
		throw new Error("下载中断");
	});
	render(<Harness initial={[notes, ability("skill", "broken"), charts, mail]} />);
	await userEvent.click(screen.getByText("打开"));
	await userEvent.click(screen.getByRole("button", { name: "更新 4 项" }));

	expect(row("notes").getByText("更新中")).toBeTruthy();
	expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("0");
	expect(installed).toEqual([]);

	await act(async () => finishNotes());
	await waitFor(() => expect(screen.getByText("成功 1 项，需要你确认 2 项，失败 1 项。")).toBeTruthy());
	expect(installed).toEqual(["notes", "charts"]);
	expect(row("notes").getByText("已更新")).toBeTruthy();
	expect(row("broken").getByText("下载中断")).toBeTruthy();
	expect(row("mail").getByRole("button", { name: "去配置" })).toBeTruthy();
	// 批量里不会自己弹出权限确认，要用户点了才打开。
	expect(document.querySelector("output")?.textContent).toBe("");

	await userEvent.click(row("charts").getByRole("button", { name: "确认权限" }));
	expect(document.querySelector("output")?.textContent).toBe("charts");
	act(() => screen.getByText("权限已确认").click());
	expect(row("charts").getByText("已更新")).toBeTruthy();
	expect(screen.getByText("成功 2 项，需要你确认 1 项，失败 1 项。")).toBeTruthy();
});

it("keeps updating after the window is closed and reports when it is done", async () => {
	let finishNotes = (): void => undefined;
	installs.set("notes", () => new Promise((resolve) => {
		finishNotes = resolve;
	}));
	render(<Harness initial={[notes]} />);
	await userEvent.click(screen.getByText("打开"));
	await userEvent.click(screen.getByRole("button", { name: "更新 1 项" }));
	await userEvent.keyboard("{Escape}");
	expect(screen.queryByRole("dialog")).toBeNull();

	await act(async () => finishNotes());
	const toasts = () => getDefaultStore().get(toastsAtom);
	await waitFor(() => expect(toasts().map((toast) => toast.message)).toEqual(["成功 1 项，需要你确认 0 项，失败 0 项。"]));
	act(() => toasts()[0]?.action?.onClick());
	expect(row("notes").getByText("已更新")).toBeTruthy();
});
