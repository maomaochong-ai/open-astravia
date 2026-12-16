// @vitest-environment jsdom
import type { InstalledPlugin, PluginPermission } from "@preload/api";
import enAbilities from "../../../../../shared/i18n/locales/en/abilities.json";
import zhAbilities from "../../../../../shared/i18n/locales/zh/abilities.json";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useMemo, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AbilitiesModel, PluginAbility } from "../../types";
import { PluginPermissionsStage } from "./PluginPermissionsStage";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({
		t: (
			key: string,
			options?: {
				permission?: string;
				command?: string;
				granted?: number;
				total?: number;
			},
		) => {
			if (options?.permission) return `${key}:${options.permission}`;
			if (options?.command) return `${key}:${options.command}`;
			if (options?.granted !== undefined) return `${key}:${options.granted}/${options.total}`;
			return key;
		},
	}),
}));

vi.mock("../../hooks/useAbilityText", () => ({
	useAbilityText: () => (item: PluginAbility) => ({ title: item.title, description: item.description }),
}));

vi.mock("./PluginPermissionVisual", () => ({
	PluginPermissionVisual: ({ permission }: { permission: string }) => (
		<div data-testid={`visual-${permission}`} />
	),
}));

vi.stubGlobal(
	"ResizeObserver",
	class {
		observe() {}
		unobserve() {}
		disconnect() {}
	},
);

function pluginAbility(overrides: Partial<PluginAbility> = {}): PluginAbility {
	return {
		type: "plugin",
		id: "plugin:demo",
		slug: "demo",
		catalogSource: { kind: "local", id: "local" },
		title: "Demo Plugin",
		description: "",
		icon: "solar:widget-5",
		category: "",
		tags: [],
		author: "",
		license: "",
		version: "1.2.0",
		installed: true,
		enabled: true,
		readonly: false,
		needsUpdate: false,
		setupRequired: false,
		busy: false,
		downloadCount: 0,
		isCustom: true,
		isBuiltin: false,
		fromMarket: false,
		searchTerms: [],
		plugin: {
			id: "demo",
			activeVersion: "1.2.0",
			source: "archive",
			enabled: true,
		} as InstalledPlugin,
		permissions: ["ui.slot.global", "workspace.read", "network.fetch"],
		grantedPermissions: ["ui.slot.global"],
		commands: ["git", "node"],
		grantedCommands: ["git"],
		...overrides,
	};
}

/** 行为明确的假模型：开关改的是这份状态，界面随之更新。 */
function StageHarness({
	initialItem,
	onClose = vi.fn(),
}: {
	initialItem: PluginAbility;
	onClose?: () => void;
}): JSX.Element {
	const [item, setItem] = useState(initialItem);
	const model = useMemo(
		() =>
			({
				setPluginPermission: (_item: PluginAbility, permission: PluginPermission, granted: boolean) => {
					setItem((current) => ({
						...current,
						grantedPermissions: granted
							? Array.from(new Set([...current.grantedPermissions, permission]))
							: current.grantedPermissions.filter((value) => value !== permission),
					}));
				},
				setPluginCommand: (_item: PluginAbility, command: string, granted: boolean) => {
					setItem((current) => ({
						...current,
						grantedCommands: granted
							? Array.from(new Set([...current.grantedCommands, command]))
							: current.grantedCommands.filter((value) => value !== command),
					}));
				},
			}) as unknown as AbilitiesModel,
		[],
	);
	return <PluginPermissionsStage item={item} model={model} onClose={onClose} />;
}

afterEach(() => {
	cleanup();
	document.body.style.pointerEvents = "";
	document.body.removeAttribute("data-scroll-locked");
});

describe("PluginPermissionsStage", () => {
	it("uses the requested permission settings copy", () => {
		expect(zhAbilities.permission.page.open).toBe("权限配置");
		expect(zhAbilities.permission.page.title).toBe("权限配置");
		expect(zhAbilities.permission.page.learn).toBe("了解配置信息");
		expect(enAbilities.permission.page.open).toBe("Permission settings");
		expect(enAbilities.permission.page.learn).toBe("How permissions work");
	});

	it("lists grouped permissions and runnable commands and toggles them directly", async () => {
		const user = userEvent.setup();
		render(<StageHarness initialItem={pluginAbility()} />);

		expect(screen.getByText("permission.page.title")).toBeTruthy();
		expect(screen.getByText("permission.group.interface.title")).toBeTruthy();
		expect(screen.getByText("permission.group.projectData.title")).toBeTruthy();
		expect(screen.getByText("permission.group.execution.title")).toBeTruthy();
		expect(screen.getByText("permission.page.commandsTitle")).toBeTruthy();
		expect(screen.getByText("permission.page.commandsHint")).toBeTruthy();
		expect(screen.getByText("permission.page.countSummary:1/3")).toBeTruthy();
		expect(screen.getByText("git")).toBeTruthy();
		expect(screen.getByText("node")).toBeTruthy();

		const workspaceSwitch = screen.getByRole<HTMLButtonElement>("switch", {
			name: "permission.page.toggleLabel:permission.workspaceRead",
		});
		expect(workspaceSwitch.getAttribute("aria-checked")).toBe("false");
		await user.click(workspaceSwitch);
		expect(workspaceSwitch.getAttribute("aria-checked")).toBe("true");
		expect(screen.getByText("permission.page.countSummary:2/3")).toBeTruthy();

		const globalSwitch = screen.getByRole<HTMLButtonElement>("switch", {
			name: "permission.page.toggleLabel:permission.uiSlotGlobal",
		});
		expect(globalSwitch.getAttribute("aria-checked")).toBe("true");
		await user.click(globalSwitch);
		expect(globalSwitch.getAttribute("aria-checked")).toBe("false");
		expect(screen.getByText("permission.page.countSummary:1/3")).toBeTruthy();

		const nodeSwitch = screen.getByRole<HTMLButtonElement>("switch", {
			name: "permission.page.commandToggleLabel:node",
		});
		expect(nodeSwitch.getAttribute("aria-checked")).toBe("false");
		await user.click(nodeSwitch);
		expect(nodeSwitch.getAttribute("aria-checked")).toBe("true");

		const gitSwitch = screen.getByRole<HTMLButtonElement>("switch", {
			name: "permission.page.commandToggleLabel:git",
		});
		expect(gitSwitch.getAttribute("aria-checked")).toBe("true");
		await user.click(gitSwitch);
		expect(gitSwitch.getAttribute("aria-checked")).toBe("false");
	});

	it("opens the learn view with risk notes and permission details, then returns to settings", async () => {
		const user = userEvent.setup();
		render(<StageHarness initialItem={pluginAbility()} />);

		await user.click(screen.getByRole("button", { name: "permission.page.learn" }));

		expect(screen.getByText("permission.page.infoTitle")).toBeTruthy();
		expect(screen.getByText("permission.page.info.controlTitle")).toBeTruthy();
		expect(screen.getByText("permission.page.info.sandboxTitle")).toBeTruthy();
		expect(screen.getByText("permission.page.info.commandsTitle")).toBeTruthy();
		expect(screen.queryByRole("switch")).toBeNull();

		await user.click(screen.getByRole("button", { name: "permission.workspaceRead" }));
		expect(screen.getByText("permission.description.workspaceRead")).toBeTruthy();
		expect(screen.getByTestId("visual-workspace.read")).toBeTruthy();
		expect(screen.getByText("permission.page.scopeTitle")).toBeTruthy();
		expect(screen.getByText("permission.page.disabledTitle")).toBeTruthy();

		await user.click(screen.getByRole("button", { name: "permission.page.backToConfig" }));
		expect(screen.getByText("permission.page.title")).toBeTruthy();
		expect(
			screen.getByRole("switch", { name: "permission.page.toggleLabel:permission.workspaceRead" }),
		).toBeTruthy();
	});

	it("keeps system and not-installed plugin switches read-only", async () => {
		const user = userEvent.setup();
		const { rerender } = render(
			<StageHarness
				initialItem={pluginAbility({
					plugin: {
						id: "demo",
						activeVersion: "1.2.0",
						source: "system",
						enabled: true,
					} as InstalledPlugin,
					grantedPermissions: [],
					grantedCommands: [],
				})}
			/>,
		);

		expect(screen.getByText("permission.page.readOnly.system")).toBeTruthy();
		const systemSwitch = screen.getByRole<HTMLButtonElement>("switch", {
			name: "permission.page.toggleLabel:permission.workspaceRead",
		});
		expect(systemSwitch.disabled).toBe(true);
		expect(systemSwitch.getAttribute("aria-checked")).toBe("true");
		await user.click(systemSwitch);
		expect(systemSwitch.getAttribute("aria-checked")).toBe("true");

		const systemCommand = screen.getByRole<HTMLButtonElement>("switch", {
			name: "permission.page.commandToggleLabel:git",
		});
		expect(systemCommand.disabled).toBe(true);
		expect(systemCommand.getAttribute("aria-checked")).toBe("true");

		rerender(
			<StageHarness
				key="uninstalled"
				initialItem={pluginAbility({ plugin: null, grantedPermissions: [], grantedCommands: [] })}
			/>,
		);
		expect(screen.getByText("permission.page.readOnly.install")).toBeTruthy();
		const uninstalledSwitch = screen.getByRole<HTMLButtonElement>("switch", {
			name: "permission.page.toggleLabel:permission.workspaceRead",
		});
		expect(uninstalledSwitch.disabled).toBe(true);
		expect(uninstalledSwitch.getAttribute("aria-checked")).toBe("false");
		const uninstalledCommand = screen.getByRole<HTMLButtonElement>("switch", {
			name: "permission.page.commandToggleLabel:git",
		});
		expect(uninstalledCommand.disabled).toBe(true);
		expect(uninstalledCommand.getAttribute("aria-checked")).toBe("false");
	});

	it("closes from the stage close button", async () => {
		const user = userEvent.setup();
		function CloseHarness(): JSX.Element {
			const [open, setOpen] = useState(true);
			return open ? (
				<PluginPermissionsStage
					item={pluginAbility()}
					model={{ setPluginPermission: vi.fn(), setPluginCommand: vi.fn() } as unknown as AbilitiesModel}
					onClose={() => setOpen(false)}
				/>
			) : (
				<p>stage closed</p>
			);
		}
		render(<CloseHarness />);

		await user.click(screen.getByRole("button", { name: "common:actions.close" }));
		expect(screen.getByText("stage closed")).toBeTruthy();
	});
});
