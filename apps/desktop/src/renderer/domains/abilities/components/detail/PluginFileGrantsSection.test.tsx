// @vitest-environment jsdom
import type { PluginFsGrant } from "@astravia-org/plugin-sdk";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PluginFileGrantsSection } from "./PluginFileGrantsSection";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string, values?: { name?: string }) => (values?.name ? `${key}:${values.name}` : key) }),
}));

let grants: PluginFsGrant[] = [];
let notify: (event: { pluginId: string }) => void = () => undefined;

beforeEach(() => {
	grants = [
		{ grantId: "g1", kind: "directory", path: "/code/site", name: "site", access: "write", available: true },
		{ grantId: "g2", kind: "file", path: "/Volumes/usb/a.csv", name: "a.csv", access: "read", available: false },
	];
	Object.assign(window, {
		astravia: {
			pluginHost: {
				onFileGrantsChanged: (handler: typeof notify) => {
					notify = handler;
					return () => undefined;
				},
				manage: {
					listFileGrants: async () => grants,
					revokeFileGrant: async (pluginId: string, grantId: string) => {
						grants = grants.filter((grant) => grant.grantId !== grantId);
						notify({ pluginId });
					},
				},
			},
		},
	});
});

afterEach(cleanup);

describe("PluginFileGrantsSection", () => {
	it("shows what the plugin can access and removes a grant when the user revokes it", async () => {
		render(<PluginFileGrantsSection pluginId="seo" />);
		await screen.findByText("site");
		expect(screen.getByTitle("/code/site").textContent).toContain("plugin.fileGrants.write");
		expect(screen.getByTitle("/Volumes/usb/a.csv").textContent).toContain("plugin.fileGrants.unavailable");

		fireEvent.click(screen.getByRole("button", { name: "plugin.fileGrants.revokeLabel:site" }));
		await waitFor(() => expect(screen.queryByText("site")).toBeNull());
		expect(screen.getByText("a.csv")).toBeTruthy();
	});

	it("takes no space when nothing was granted", async () => {
		grants = [];
		const { container } = render(<PluginFileGrantsSection pluginId="seo" />);
		await waitFor(() => expect(container.innerHTML).toBe(""));
	});
});
