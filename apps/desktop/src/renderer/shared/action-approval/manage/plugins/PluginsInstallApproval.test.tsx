// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { PluginsInstallFromPathApproval } from "./PluginsInstallFromPathApproval";
import { PluginsInstallFromUrlApproval } from "./PluginsInstallFromUrlApproval";

const state: { approval: unknown } = { approval: null };

vi.mock("../../useActionApproval", () => ({
	useActionApproval: () => state.approval,
}));

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("../useManageApprovalShell", () => ({
	useManageApprovalFrame: () => ({
		t: (key: string) => key,
		frameLabels: (permission: string, confirm: string) => ({
			reject: "actionApproval.reject",
			confirm,
			responding: "actionApproval.processing",
			permission,
		}),
	}),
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
	Button: ({ children, onClick, disabled }: { children?: unknown; onClick?: () => void; disabled?: boolean }) => (
		<button type="button" onClick={onClick} disabled={disabled}>
			{children as never}
		</button>
	),
}));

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

describe("plugin install approval card", () => {
	it("installs the edited URL and keeps the host verification fields", async () => {
		const approval = approvalFor("plugins.install-from-url", {
			operation: "install-from-url",
			url: "https://plugins.example.com/acme-tools-1.2.3.astraviapkg",
			expectedId: "acme.tools",
			expectedSha256: "a".repeat(64),
			grantedPermissions: ["files.read"],
		});
		state.approval = approval;
		render(<PluginsInstallFromUrlApproval />);

		// 卡片给出包名、版本与来源，而不是一堆字段。
		expect(await screen.findByText("acme-tools")).toBeTruthy();
		expect(screen.getByText("v1.2.3")).toBeTruthy();
		expect(screen.getByText("manageApproval.plugins.install.sources.url")).toBeTruthy();
		expect(screen.getByText("plugins.example.com")).toBeTruthy();

		const user = userEvent.setup();
		await user.click(screen.getByRole("button", { name: "manageApproval.plugins.install.edit" }));
		const address = screen.getByRole("textbox", { name: "manageApproval.fields.url" });
		await user.clear(address);
		await user.type(address, "  https://mirror.example.com/acme-tools-1.2.3.astraviapkg  ");
		await user.click(screen.getByRole("button", { name: "manageApproval.plugins.ops.install-from-url.confirm" }));

		expect(approval.approve).toHaveBeenCalledWith({
			operation: "install-from-url",
			url: "https://mirror.example.com/acme-tools-1.2.3.astraviapkg",
			expectedId: "acme.tools",
			expectedSha256: "a".repeat(64),
			grantedPermissions: ["files.read"],
			approvalUi: "plugins.install-from-url",
		});
	});

	it("flags a plain-HTTP address", async () => {
		state.approval = approvalFor("plugins.install-from-url", {
			operation: "install-from-url",
			url: "http://plugins.example.com/acme-tools-1.2.3.astraviapkg",
		});
		render(<PluginsInstallFromUrlApproval />);

		expect(await screen.findByText("manageApproval.plugins.install.insecure.value")).toBeTruthy();
	});

	it("does not warn about a plain-HTTP address that was edited to HTTPS", async () => {
		state.approval = approvalFor("plugins.install-from-url", {
			operation: "install-from-url",
			url: "http://plugins.example.com/acme-tools-1.2.3.astraviapkg",
		});
		render(<PluginsInstallFromUrlApproval />);

		const user = userEvent.setup();
		await user.click(screen.getByRole("button", { name: "manageApproval.plugins.install.edit" }));
		const address = screen.getByRole("textbox", { name: "manageApproval.fields.url" });
		await user.clear(address);
		await user.type(address, "https://plugins.example.com/acme-tools-1.2.3.astraviapkg");

		expect(screen.queryByText("manageApproval.plugins.install.insecure.value")).toBeNull();
	});

	it("installs the edited local path and keeps the expected digest", async () => {
		const approval = approvalFor("plugins.install-from-path", {
			operation: "install-from-path",
			path: "D:/plugins/acme-tools-2.0.0.astraviapkg",
			expectedSha256: "b".repeat(64),
			enable: false,
		});
		state.approval = approval;
		render(<PluginsInstallFromPathApproval />);

		expect(await screen.findByText("acme-tools")).toBeTruthy();
		expect(screen.getByText("v2.0.0")).toBeTruthy();

		const user = userEvent.setup();
		await user.click(screen.getByRole("button", { name: "manageApproval.plugins.install.edit" }));
		const address = screen.getByRole("textbox", { name: "manageApproval.fields.path" });
		await user.clear(address);
		await user.type(address, "D:/mirror/acme-tools-2.0.0.astraviapkg");
		await user.click(screen.getByRole("button", { name: "manageApproval.plugins.ops.install-from-path.confirm" }));

		expect(approval.approve).toHaveBeenCalledWith({
			operation: "install-from-path",
			path: "D:/mirror/acme-tools-2.0.0.astraviapkg",
			expectedSha256: "b".repeat(64),
			enable: false,
			approvalUi: "plugins.install-from-path",
		});
	});

	it("does not let an unreadable request be approved", async () => {
		state.approval = approvalFor("plugins.install-from-url", { unexpected: true });
		render(<PluginsInstallFromUrlApproval />);

		expect(await screen.findByRole("dialog")).toBeTruthy();
		expect((screen.getByRole("button", { name: "manageApproval.plugins.ops.install-from-url.confirm" }) as HTMLButtonElement).disabled).toBe(true);
	});
});
