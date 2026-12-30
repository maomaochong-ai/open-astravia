// @vitest-environment jsdom
import type { GitHubInspection, GitHubPluginCandidate, GitHubSkillCandidate, PluginSetupInput } from "@preload/api";
import { i18n, initI18n } from "@shared/i18n";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type GitHubBuildRequest, GitHubInstallStage } from "./GitHubInstallStage";

vi.stubGlobal(
	"ResizeObserver",
	class {
		observe() {}
		unobserve() {}
		disconnect() {}
	},
);

function plugin(id: string, status: GitHubPluginCandidate["status"] = "ready"): GitHubPluginCandidate {
	return {
		key: `plugin:${id}`,
		status,
		directory: `packages/${id}`,
		preview: {
			path: `/staged/${id}.astraviapkg`,
			fileName: `${id}.astraviapkg`,
			sha256: "a".repeat(64),
			id,
			name: `Plugin ${id}`,
			version: "1.0.0",
			defaultLocale: "zh",
			locales: {},
			permissions: ["fs.read"],
			commands: [],
		},
	};
}

function skill(name: string, status: GitHubSkillCandidate["status"] = "ready"): GitHubSkillCandidate {
	return { key: `skill:${name}`, status, name, description: `About ${name}` };
}

let result: Partial<GitHubInspection> | Error;
let installed: string[];
let setups: Record<string, PluginSetupInput>;
let closed: string[];
let builds: GitHubBuildRequest[];

beforeEach(async () => {
	initI18n();
	await i18n.changeLanguage("zh");
	installed = [];
	setups = {};
	closed = [];
	builds = [];
	const previews = new Map<string, GitHubPluginCandidate["preview"]>();
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			abilities: {
				inspectGitHub: async (id: string) => {
					if (result instanceof Error) throw result;
					const inspection: GitHubInspection = {
						id,
						repository: "acme/tools",
						url: "https://github.com/acme/tools",
						plugins: [],
						skills: [],
						marketplace: false,
						releasesSkipped: false,
						...result,
					};
					for (const { preview } of inspection.plugins) previews.set(preview.path, preview);
					return inspection;
				},
				installFromGitHub: async (_id: string, key: string) => {
					installed.push(key);
					return { name: key, version: "1.0.0" };
				},
				disposeGitHubInspection: async () => undefined,
				onGitHubInspectionProgress: () => () => undefined,
			},
			plugins: {
				previewPackage: async (path: string) => previews.get(path),
				applySetup: async (id: string, setup: PluginSetupInput) => {
					setups[id] = setup;
				},
			},
		},
	});
});

afterEach(() => {
	cleanup();
	document.body.style.pointerEvents = "";
});

async function inspect() {
	const user = userEvent.setup();
	render(
		<GitHubInstallStage
			onClose={() => closed.push("closed")}
			onInstalled={() => undefined}
			onDone={() => closed.push("done")}
			onAddSource={async () => undefined}
			onBuild={(request) => builds.push(request)}
		/>,
	);
	await user.type(screen.getByRole("textbox", { name: "GitHub 地址" }), "acme/tools{Enter}");
	return user;
}

describe("GitHubInstallStage", () => {
	it("installs chosen skills at once and plugins only after their permissions are confirmed", async () => {
		result = { plugins: [plugin("one"), plugin("two")], skills: [skill("review"), skill("mine", "conflict")] };
		const user = await inspect();
		await user.click(await screen.findByRole("checkbox", { name: "Plugin one" }));
		await user.click(screen.getByRole("checkbox", { name: "review" }));
		expect(screen.queryByRole("checkbox", { name: "mine" })).toBeNull();
		await user.click(screen.getByRole("button", { name: "安装所选（2）" }));

		const confirm = await screen.findByRole("button", { name: "安装" });
		expect(installed).toEqual(["skill:review"]);
		expect(screen.getByText(/来自 acme\/tools，Astravia 没有审核过/)).toBeTruthy();
		await user.click(confirm);
		await waitFor(() => expect(closed).toEqual(["done"]));
		expect(installed).toEqual(["skill:review", "plugin:one"]);
		expect(Object.keys(setups)).toEqual(["one"]);
	});

	it("goes straight to the permissions of a lone plugin, and back to the list when declined", async () => {
		result = { plugins: [plugin("one")] };
		const user = await inspect();
		await user.click(await screen.findByRole("button", { name: "取消" }));
		expect(await screen.findByRole("checkbox", { name: "Plugin one" })).toBeTruthy();
		expect(installed).toEqual([]);
		expect(closed).toEqual([]);
	});

	it("offers to build a plugin that only has source code", async () => {
		result = { plugins: [plugin("draft", "source-only")] };
		const user = await inspect();
		await user.click(await screen.findByRole("button", { name: "让 Astravia 构建" }));
		expect(builds).toEqual([
			{ name: "Plugin draft", url: "https://github.com/acme/tools", directory: "packages/draft" },
		]);
	});

	it("explains a failure in the user's language", async () => {
		result = new Error("Error invoking remote method 'x': GitHubInstallError: github-install:not-found");
		await inspect();
		expect((await screen.findByRole("alert")).textContent).toContain("没有找到这个仓库");
	});
});
