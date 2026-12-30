// @vitest-environment jsdom
import type { InstalledPlugin } from "@preload/api";
import { defaultConversationCwdAtom } from "@shared/store/atoms";
import { MAIN_SPACE, spacesAtom } from "@shared/store/spaces";
import { getDefaultStore } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPluginProjectsApi, createPluginSpacesApi } from "./plugin-projects-api";

const store = getDefaultStore();
const describeSession = vi.fn();
let fireProjectsChanged: () => void = () => undefined;

function plugin(granted = true): InstalledPlugin {
	const permissions = granted ? ["projects.read"] : [];
	return {
		id: "picker",
		activeVersion: "1.0.0",
		permissions,
		grantedPermissions: permissions,
	} as unknown as InstalledPlugin;
}

beforeEach(() => {
	describeSession.mockReset().mockResolvedValue(null);
	Object.assign(window, {
		astravia: {
			project: {
				list: async () => ({
					workspacePath: "/home/me/astravia",
					projects: [
						{ path: "/code/app", name: "My App" },
						{ path: "/code/app/packages/ui" },
						{ path: "ssh://host-1/srv/api" },
						{ path: "/home/me/chat" },
					],
					archivedProjects: [{ path: "/code/old" }],
				}),
			},
			config: {
				onProjectsChanged: (handler: () => void) => {
					fireProjectsChanged = handler;
					return () => {
						fireProjectsChanged = () => undefined;
					};
				},
			},
			worktrees: { describeSession },
		},
	});
	store.set(defaultConversationCwdAtom, "/home/me/chat");
	store.set(spacesAtom, {
		...store.get(spacesAtom),
		selected: MAIN_SPACE,
		spaces: [{ id: "work", name: "Work" }],
		projects: { "/code/app": "work" },
	} as never);
});

describe("ctx.projects", () => {
	it("lists sidebar projects with cwd, name, location and space, without the conversation area", async () => {
		const projects = await createPluginProjectsApi(plugin(), []).list();
		expect(projects).toEqual([
			{ cwd: "/code/app", name: "My App", location: "local", archived: false, spaceId: "work" },
			{ cwd: "/code/app/packages/ui", name: "ui", location: "local", archived: false, spaceId: MAIN_SPACE },
			{ cwd: "ssh://host-1/srv/api", name: "api", location: "ssh", archived: false, spaceId: MAIN_SPACE },
		]);
	});

	it("filters by space and includes archived projects on request", async () => {
		const api = createPluginProjectsApi(plugin(), []);
		expect((await api.list({ spaceId: "work" })).map((p) => p.cwd)).toEqual(["/code/app"]);
		expect((await api.list({ includeArchived: true })).at(-1)).toMatchObject({ cwd: "/code/old", archived: true });
	});

	it("resolves subfolders to the innermost project and conversations to null", async () => {
		const api = createPluginProjectsApi(plugin(), []);
		expect((await api.resolve("/code/app/src"))?.cwd).toBe("/code/app");
		expect((await api.resolve("/code/app/packages/ui/src"))?.cwd).toBe("/code/app/packages/ui");
		expect((await api.resolve("/code/app/.astravia/worktrees/fix"))?.cwd).toBe("/code/app");
		expect((await api.resolve("ssh://host-1/srv/api/src"))?.cwd).toBe("ssh://host-1/srv/api");
		expect(await api.resolve("/code/application")).toBeNull();
		expect(await api.resolve("/home/me/chat/2026")).toBeNull();
		expect(await api.resolve("")).toBeNull();
	});

	it("resolves a worktree stored outside the project through its session record", async () => {
		describeSession.mockResolvedValue({ projectCwd: "/code/app" });
		expect((await createPluginProjectsApi(plugin(), []).resolve("/wt/abc"))?.spaceId).toBe("work");
	});

	it("notifies on list and membership changes, not on space selection, and stops with the plugin", () => {
		const disposers: Array<() => void> = [];
		let notified = 0;
		createPluginProjectsApi(plugin(), disposers).onDidChange(() => {
			notified += 1;
		});
		fireProjectsChanged();
		expect(notified).toBe(1);
		store.set(spacesAtom, { ...store.get(spacesAtom), selected: "work" } as never);
		expect(notified).toBe(1);
		store.set(spacesAtom, { ...store.get(spacesAtom), projects: {} } as never);
		expect(notified).toBe(2);
		for (const dispose of disposers) dispose();
		fireProjectsChanged();
		store.set(spacesAtom, { ...store.get(spacesAtom), projects: { "/code/app": "work" } } as never);
		expect(notified).toBe(2);
	});

	it("requires projects.read", async () => {
		await expect(createPluginProjectsApi(plugin(false), []).list()).rejects.toThrow("projects.read");
		expect(() => createPluginSpacesApi(plugin(false), []).getSelected()).toThrow("projects.read");
	});
});

describe("ctx.spaces", () => {
	it("puts the main space first and reports the selection", async () => {
		const api = createPluginSpacesApi(plugin(), []);
		expect(await api.list()).toEqual([
			expect.objectContaining({ id: MAIN_SPACE, isMain: true }),
			{ id: "work", name: "Work", isMain: false },
		]);
		const selected: unknown[] = [];
		let changes = 0;
		api.onDidSelect((space) => selected.push(space));
		api.onDidChange(() => {
			changes += 1;
		});
		store.set(spacesAtom, { ...store.get(spacesAtom), selected: "work" } as never);
		expect(selected).toEqual([{ id: "work", name: "Work", isMain: false }]);
		expect(changes).toBe(0);
		store.set(spacesAtom, { ...store.get(spacesAtom), spaces: [{ id: "work", name: "Job" }] } as never);
		expect(changes).toBe(1);
		expect(api.getSelected().name).toBe("Job");
	});
});
