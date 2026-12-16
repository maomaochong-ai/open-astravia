// @vitest-environment jsdom
import type { InstalledPlugin } from "@preload/api";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AbilitiesModel, PluginAbility } from "../../types";
import { AbilityDetailView } from "./AbilityDetailView";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({
		t: (key: string, options?: { permission?: string; command?: string }) => {
			if (options?.permission) return `${key}:${options.permission}`;
			if (options?.command) return `${key}:${options.command}`;
			return key;
		},
		i18n: { language: "zh" },
	}),
}));

vi.mock("../../hooks/useAbilityText", () => ({
	useAbilityText: () => (item: PluginAbility) => ({ title: item.title, description: item.description }),
}));

vi.mock("@astravia-org/theme-ui/overlays", () => ({
	DetailDrawerEnter: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock("./AbilityDetailHeader", () => ({
	AbilityDetailHeader: ({ primaryAside }: { primaryAside?: ReactNode }) => <div>{primaryAside}</div>,
}));
vi.mock("./AbilityDetailBlocks", () => ({ AbilityDetailBlocks: () => null }));
vi.mock("./AbilityMarkdownBody", () => ({ AbilityMarkdownBody: () => null }));
vi.mock("./AbilityShowcaseList", () => ({ AbilityShowcaseList: () => null }));
vi.mock("./AbilityMetaList", () => ({ AbilityMetaList: () => null }));
vi.mock("./PluginAbilitySection", () => ({ PluginAbilitySection: () => null }));
vi.mock("./PluginAbilityDetailSlotHost", () => ({ PluginAbilityDetailSlotHost: () => null }));
vi.mock("./BundleMembersSection", () => ({ BundleMembersSection: () => null }));
vi.mock("./BundleInstallDialog", () => ({ BundleInstallDialog: () => null }));
vi.mock("./BundleUninstallDialog", () => ({ BundleUninstallDialog: () => null }));
vi.mock("./McpAbilitySection", () => ({ McpAbilitySection: () => null }));
vi.mock("./McpAbilitySettingsView", () => ({ McpAbilitySettingsView: () => null }));
vi.mock("./McpToolsSection", () => ({ McpToolsSection: () => null }));

vi.stubGlobal(
	"ResizeObserver",
	class {
		observe() {}
		unobserve() {}
		disconnect() {}
	},
);
vi.stubGlobal("matchMedia", () => ({
	matches: false,
	addEventListener: vi.fn(),
	removeEventListener: vi.fn(),
	addListener: vi.fn(),
	removeListener: vi.fn(),
}));

function pluginAbility(): PluginAbility {
	return {
		type: "plugin",
		id: "plugin:demo",
		slug: "demo",
		catalogSource: { kind: "local", id: "local" },
		title: "Demo Plugin",
		description: "Demo description",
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
		permissions: ["workspace.read"],
		grantedPermissions: [],
		commands: ["git"],
		grantedCommands: [],
	};
}

afterEach(() => {
	cleanup();
	document.body.style.pointerEvents = "";
	document.body.removeAttribute("data-scroll-locked");
});

describe("AbilityDetailView permission settings stage", () => {
	it("opens permission settings as a stage over the detail page and closes back to it", async () => {
		const user = userEvent.setup();
		const model = {
			detailErrors: [],
			reloadPlugin: vi.fn(),
			setPluginPermission: vi.fn(),
			setPluginCommand: vi.fn(),
			install: vi.fn(),
			toggle: vi.fn(),
			uninstall: vi.fn(),
			setup: vi.fn(),
			configure: vi.fn(),
			revokeAuthorization: vi.fn(),
		} as unknown as AbilitiesModel;

		render(<AbilityDetailView item={pluginAbility()} model={model} onBack={vi.fn()} />);
		expect(document.querySelector('[data-slot="dialog-stage"]')).toBeNull();
		expect(screen.getByText("detail.noContent")).toBeTruthy();

		await user.click(screen.getByRole("button", { name: "permission.page.open" }));

		const stage = document.querySelector<HTMLElement>('[data-slot="dialog-stage"]');
		expect(stage).not.toBeNull();
		expect(stage?.textContent).toContain("permission.page.title");
		expect(stage?.textContent).toContain("permission.page.learn");
		expect(stage?.textContent).toContain("git");
		expect(stage?.querySelector('[role="switch"]')).not.toBeNull();
		// 详情页仍在原位，权限配置不再占用抽屉内部页面。
		expect(screen.getByText("detail.noContent")).toBeTruthy();

		await user.click(screen.getByRole("button", { name: "common:actions.close" }));
		await waitFor(() => expect(document.querySelector('[data-slot="dialog-stage"]')).toBeNull());
		expect(screen.getByText("detail.noContent")).toBeTruthy();
	});
});
