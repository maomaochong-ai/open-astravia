// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { PluginConnectionStatus } from "@astravia-org/plugin-sdk";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PluginConnectionsSection } from "./PluginConnectionsSection";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({
		t: (key: string, values?: { name?: string }) => (values?.name ? `${key}:${values.name}` : key),
	}),
}));

const base = { configured: true, scopes: [], expiresAt: null, redirectUri: null };
let connections: PluginConnectionStatus[] = [];

beforeEach(() => {
	connections = [
		{ ...base, providerId: "gsc", label: "Google", connected: true, needsReauth: false, account: "me@example.com" },
		{ ...base, providerId: "bing", label: "Bing", connected: false, needsReauth: true, account: "me@example.com" },
	];
	let notify: (event: { pluginId: string }) => void = () => undefined;
	Object.assign(window, {
		astravia: {
			pluginHost: {
				onConnectionChanged: (handler: typeof notify) => {
					notify = handler;
					return () => undefined;
				},
				manage: {
					listConnections: async () => connections,
					disconnect: async (pluginId: string, providerId: string) => {
						connections = connections.filter((entry) => entry.providerId !== providerId);
						notify({ pluginId });
					},
				},
			},
		},
	});
});

afterEach(cleanup);

it("shows connected accounts, tells when to sign in again, and disconnects", async () => {
	render(<PluginConnectionsSection pluginId="seo" />);
	await screen.findByText("Google");
	expect(screen.getByText("me@example.com")).toBeTruthy();
	expect(screen.getByText("plugin.connections.needsReauth")).toBeTruthy();

	fireEvent.click(screen.getByRole("button", { name: "plugin.connections.disconnectLabel:Google" }));
	await waitFor(() => expect(screen.queryByText("Google")).toBeNull());
	expect(screen.getByText("Bing")).toBeTruthy();
});
