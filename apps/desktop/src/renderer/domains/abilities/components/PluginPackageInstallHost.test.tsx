// @vitest-environment jsdom
import type { PluginInstallOptions, PluginPackagePreview, PluginSetupInput } from "@preload/api";
import { pluginPackageInstallQueueAtom, toastsAtom } from "@shared/store/atoms";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getDefaultStore } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PluginPackageInstallHost } from "./PluginPackageInstallHost";

vi.mock("react-i18next", async (importOriginal) => ({
	...(await importOriginal<typeof import("react-i18next")>()),
	useTranslation: () => ({ t: (key: string) => key }),
}));
vi.stubGlobal(
	"ResizeObserver",
	class {
		observe() {}
		unobserve() {}
		disconnect() {}
	},
);

function preview(overrides: Partial<PluginPackagePreview> = {}): PluginPackagePreview {
	return {
		path: "/Downloads/demo.astraviapkg",
		fileName: "demo.astraviapkg",
		sha256: "a".repeat(64),
		id: "demo",
		name: "Demo Plugin",
		version: "1.2.0",
		defaultLocale: "zh",
		locales: {},
		permissions: ["fs.read", "network.fetch"],
		commands: ["node"],
		...overrides,
	};
}

let opened: string[];
/** What the host ended up with, instead of which calls were made. */
let installed: Array<{ path: string; options?: PluginInstallOptions; setup?: PluginSetupInput }>;
let announce: () => void;
const plugins = {
	previewPackage: vi.fn<(path: string) => Promise<PluginPackagePreview>>(),
	installFromPath: vi.fn(async (path: string, options?: PluginInstallOptions) => {
		installed.push({ path, options });
	}),
	applySetup: async (_id: string, setup: PluginSetupInput) => {
		const latest = installed.at(-1);
		if (latest) latest.setup = setup;
	},
	takeOpenedPackages: vi.fn(async () => opened.splice(0)),
	onPackageOpened: vi.fn((listener: () => void) => {
		announce = listener;
		return () => undefined;
	}),
};

beforeEach(() => {
	opened = [];
	installed = [];
	plugins.previewPackage.mockImplementation(async (path) => preview({ path }));
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: { plugins, fs: { pathForFile: (file: File) => `/Downloads/${file.name}` } },
	});
});

afterEach(() => {
	cleanup();
	getDefaultStore().set(pluginPackageInstallQueueAtom, []);
	getDefaultStore().set(toastsAtom, []);
	document.body.style.pointerEvents = "";
});

function drop(target: Element | Window, ...names: string[]): boolean {
	return fireEvent.drop(target, { dataTransfer: { types: ["Files"], files: names.map((name) => new File(["x"], name)) } });
}

describe("PluginPackageInstallHost", () => {
	it("installs a package opened before the window was ready, with only the access the user left on", async () => {
		const user = userEvent.setup();
		opened = ["/Downloads/demo.astraviapkg"];
		render(<PluginPackageInstallHost />);

		expect(await screen.findByText("Demo Plugin")).toBeTruthy();
		expect(installed).toEqual([]);
		await user.click(screen.getByRole("switch", { name: "permission.networkFetch" }));
		await user.click(screen.getByRole("button", { name: "plugin.package.install" }));

		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(installed).toEqual([
			{
				path: "/Downloads/demo.astraviapkg",
				options: {
					source: "archive",
					expectedId: "demo",
					expectedVersion: "1.2.0",
					expectedSha256: "a".repeat(64),
				},
				setup: { enabled: true, grantedPermissions: ["fs.read"], grantedCommands: ["node"] },
			},
		]);
		expect(getDefaultStore().get(toastsAtom)).toHaveLength(1);
	});

	it("installs nothing when the user cancels, then moves on to the next dropped package", async () => {
		const user = userEvent.setup();
		render(<PluginPackageInstallHost />);
		drop(document.body, "one.astraviapkg", "notes.txt", "two.ASTRAVIAPKG");

		expect(await screen.findByText("one.astraviapkg")).toBeTruthy();
		await user.click(await screen.findByRole("button", { name: "actions.cancel" }));

		expect(await screen.findByText("two.ASTRAVIAPKG")).toBeTruthy();
		await user.click(await screen.findByRole("button", { name: "actions.cancel" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(installed).toEqual([]);
	});

	it("ignores drops without a plugin package", () => {
		render(<PluginPackageInstallHost />);
		expect(drop(document.body, "notes.txt")).toBe(true);
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("keeps existing choices and preselects only new permissions when replacing a version", async () => {
		plugins.previewPackage.mockResolvedValue(
			preview({
				installed: {
					version: "1.0.0",
					enabled: false,
					permissions: ["fs.read"],
					grantedPermissions: [],
					commands: ["node"],
					grantedCommands: [],
				},
			}),
		);
		render(<PluginPackageInstallHost />);
		opened = ["/Downloads/demo.astraviapkg"];
		announce();

		const user = userEvent.setup();
		await user.click(await screen.findByRole("button", { name: "plugin.package.replace" }));

		await waitFor(() =>
			expect(installed[0]?.setup).toEqual({
				enabled: false,
				grantedPermissions: ["network.fetch"],
				grantedCommands: [],
			}),
		);
	});

	it("explains why a package cannot be installed and offers no install button", async () => {
		plugins.previewPackage.mockRejectedValueOnce(
			new Error("Error invoking remote method 'astravia:plugins:preview-package': Error: plugin.json not found"),
		);
		render(<PluginPackageInstallHost />);
		drop(document.body, "broken.astraviapkg");

		expect((await screen.findByRole("alert")).textContent).toBe("plugin.json not found");
		expect(screen.queryByRole("button", { name: "plugin.package.install" })).toBeNull();

		cleanup();
		getDefaultStore().set(pluginPackageInstallQueueAtom, []);
		plugins.previewPackage.mockResolvedValueOnce(preview({ blocked: "system-plugin" }));
		render(<PluginPackageInstallHost />);
		drop(document.body, "builtin.astraviapkg");
		expect(await screen.findByText("plugin.package.blockedSystem")).toBeTruthy();
	});

	it("keeps the stage open with the reason when installation fails, so it can be retried", async () => {
		const user = userEvent.setup();
		plugins.installFromPath.mockRejectedValueOnce(new Error("disk full"));
		render(<PluginPackageInstallHost />);
		drop(document.body, "demo.astraviapkg");

		await user.click(await screen.findByRole("button", { name: "plugin.package.install" }));
		expect((await screen.findByRole("alert")).textContent).toBe("disk full");
		expect(installed).toEqual([]);

		await user.click(screen.getByRole("button", { name: "plugin.package.install" }));
		await waitFor(() => expect(installed.map((entry) => entry.setup?.enabled)).toEqual([true]));
	});
});
