// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AbilitiesModel, PluginAbility } from "../types";
import { PluginInstallSetupDialog } from "./PluginInstallSetupDialog";

vi.mock("@shared/store/atoms", () => ({ confirmDialogAtom: {} }));
vi.mock("jotai", () => ({ useSetAtom: () => vi.fn() }));
vi.mock("react-i18next", () => ({
	useTranslation: () => ({
		t: (key: string, values?: { author?: string }) => (values?.author ? `${key}:${values.author}` : key),
	}),
}));
vi.mock("../hooks/useAbilityText", () => ({
	useAbilityText: () => (item: PluginAbility) => ({ title: item.title, description: item.description }),
}));

vi.stubGlobal(
	"ResizeObserver",
	class {
		observe() {}
		unobserve() {}
		disconnect() {}
	},
);

afterEach(() => {
	cleanup();
	document.body.style.pointerEvents = "";
	document.body.removeAttribute("data-scroll-locked");
});

describe("PluginInstallSetupDialog", () => {
	it("opens as a stage and applies enabled state, permissions and commands", async () => {
		const user = userEvent.setup();
		const applyPluginSetup = vi.fn();
		const item = {
			type: "plugin",
			title: "Demo Plugin",
			icon: "solar:widget-5",
			version: "1.2.0",
			enabled: false,
			busy: false,
			permissions: [],
			grantedPermissions: [],
			commands: ["node"],
			grantedCommands: [],
			setupMode: "install",
		} as unknown as PluginAbility;

		render(
			<PluginInstallSetupDialog
				item={item}
				model={{ applyPluginSetup } as unknown as AbilitiesModel}
				onClose={vi.fn()}
			/>,
		);

		expect(document.querySelector('[data-slot="dialog-stage"]')).not.toBeNull();
		expect(screen.getByText("plugin.trustNotice")).toBeTruthy();
		expect(screen.getByText("plugin.setupEnableHint")).toBeTruthy();
		expect(screen.getByText("node")).toBeTruthy();
		await user.click(screen.getByRole("button", { name: "actions.confirm" }));
		expect(applyPluginSetup).toHaveBeenCalledWith(item, {
			enabled: true,
			grantedPermissions: [],
			grantedCommands: ["node"],
		});
	});

	it("names the GitHub account behind an unreviewed plugin instead of the general notice", () => {
		const item = {
			type: "plugin",
			title: "Demo Plugin",
			icon: "solar:widget-5",
			version: "1.2.0",
			author: "Astravia Team",
			market: { author: "alice" },
			communityTrust: "unreviewed",
			permissions: [],
			grantedPermissions: [],
			commands: [],
			grantedCommands: [],
			setupMode: "install",
		} as unknown as PluginAbility;
		render(<PluginInstallSetupDialog item={item} model={{} as AbilitiesModel} onClose={vi.fn()} />);
		expect(screen.getByText("community.notice.unreviewed:alice")).toBeTruthy();
		expect(screen.queryByText("plugin.trustNotice")).toBeNull();
	});
});
