// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { InstalledPlugin } from "@preload/api.js";
import { PluginsReloadApproval } from "./PluginsReloadApproval";
import { PluginsSetEnabledApproval } from "./PluginsSetEnabledApproval";
import { PluginsUninstallApproval } from "./PluginsUninstallApproval";

const state: { approval: unknown } = { approval: null };

vi.mock("../../useActionApproval", () => ({
	useActionApproval: () => state.approval,
}));

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("@astravia-org/theme-ui/shared", () => ({
	StageDialogContent: ({ artwork, children }: { artwork?: unknown; children?: unknown }) => (
		<div role="dialog">
			<div>{artwork as never}</div>
			<div>{children as never}</div>
		</div>
	),
}));

vi.mock("radix-ui", () => ({
	Dialog: {
		Root: ({ children }: { children?: unknown }) => <div>{children as never}</div>,
		Title: ({ children }: { children?: unknown }) => <h1>{children as never}</h1>,
		Description: ({ children }: { children?: unknown }) => <p>{children as never}</p>,
	},
}));

vi.mock("../../../components/ui/button", () => ({
	Button: ({ children, onClick }: { children?: unknown; onClick?: () => void }) => (
		<button type="button" onClick={onClick}>
			{children as never}
		</button>
	),
}));

const plugin: InstalledPlugin = {
	id: "acme.plugin",
	name: "Acme Tools",
	version: "1.2.3",
	activeVersion: "1.2.4",
	author: "Acme",
	enabled: true,
	source: "remote",
	iconUrl: "https://icons.example.com/acme.png",
} as unknown as InstalledPlugin;

beforeAll(() => {
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: { plugins: { list: async () => [plugin] } },
	});
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			unobserve() {}
			disconnect() {}
		},
	);
});

function approvalFor(permission: string, input: unknown) {
	return {
		request: { approvalId: "a1", permission, input },
		responding: false,
		error: null,
		approve: vi.fn(),
		reject: vi.fn(),
		countdown: { formatted: "" },
	};
}

describe("plugin manage approvals as a stage", () => {
	it("reload shows the installed plugin's name, running version and current state", async () => {
		state.approval = approvalFor("plugins.reload", { operation: "reload", id: "acme.plugin" });
		render(<PluginsReloadApproval />);

		expect(await screen.findByText("Acme Tools")).toBeTruthy();
		expect(screen.getByText("v1.2.4")).toBeTruthy();
		expect(screen.getByText("manageApproval.plugins.stage.states.enabled")).toBeTruthy();
		expect(screen.getByText("manageApproval.plugins.stage.sources.url")).toBeTruthy();
		expect(screen.getByText("manageApproval.plugins.stage.titles.reload")).toBeTruthy();
	});

	it("uninstall is destructive and states what is removed", async () => {
		state.approval = approvalFor("plugins.uninstall", { operation: "uninstall", id: "acme.plugin" });
		render(<PluginsUninstallApproval />);

		expect(await screen.findByText("Acme Tools")).toBeTruthy();
		expect(screen.getByText("manageApproval.plugins.ops.uninstall.warning")).toBeTruthy();
		expect(screen.getByText("manageApproval.plugins.stage.titles.uninstall")).toBeTruthy();
	});

	it("set-enabled lets the user flip the choice and approves with the chosen value", async () => {
		const approval = approvalFor("plugins.set-enabled", {
			operation: "set-enabled",
			id: "acme.plugin",
			enabled: false,
		});
		state.approval = approval;
		render(<PluginsSetEnabledApproval />);

		expect(await screen.findByText("Acme Tools")).toBeTruthy();
		const user = userEvent.setup();
		// 请求说「关闭」，用户在卡片里改选「开启」。
		await user.click(screen.getByRole("radio", { name: "manageApproval.plugins.stage.tags.enable" }));
		await user.click(screen.getByRole("button", { name: "manageApproval.plugins.stage.confirms.enable" }));

		expect(approval.approve).toHaveBeenCalledWith({
			operation: "set-enabled",
			id: "acme.plugin",
			enabled: true,
			approvalUi: "plugins.set-enabled",
		});
	});

	it("falls back to the raw request when the input cannot be read", async () => {
		state.approval = approvalFor("plugins.reload", { unexpected: true });
		render(<PluginsReloadApproval />);
		await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
	});

	it("shows the default icon when the plugin icon cannot be drawn", async () => {
		state.approval = approvalFor("plugins.reload", { operation: "reload", id: "acme.plugin" });
		const { container } = render(<PluginsReloadApproval />);

		const image = await waitFor(() => {
			const found = container.querySelector("img");
			expect(found).toBeTruthy();
			return found as HTMLImageElement;
		});
		fireEvent.error(image);

		await waitFor(() => expect(container.querySelector("[class*='solar--widget-add-linear']")).toBeTruthy());
	});
});
