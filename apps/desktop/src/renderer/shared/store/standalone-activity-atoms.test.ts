// @vitest-environment jsdom
import { createStore } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** 重新加载模块并新建 store，相当于重启应用。 */
async function launch() {
	vi.resetModules();
	const atoms = await import("./standalone-activity-atoms");
	const { enterStandaloneModeAtom, exitStandaloneModeAtom } = await import("./activity-standalone-actions");
	const store = createStore();
	const openSession = (scope: string) =>
		store.set(atoms.standaloneActivityHostAtom, {
			scope,
			workspaceId: "/project",
			tabs: [
				{ key: "file", label: "File" },
				{ key: "browser", label: "Browser" },
			],
			offBar: [],
		});
	return {
		store,
		atoms,
		openSession,
		enter: (key: "file" | "browser") => store.set(enterStandaloneModeAtom, key),
		exit: () => store.set(exitStandaloneModeAtom),
		setDefault: (layout: "split" | "standalone") => store.set(atoms.defaultSessionLayoutAtom, layout),
		claim: (from: string, to: string) => store.set(atoms.claimNewSessionLayoutAtom, { from, to }),
		showNewSession: (scope: string) => store.set(atoms.showNewSessionTabAtom, scope),
		view: () => {
			const { enabled, tabs, active } = store.get(atoms.standaloneActivityViewAtom);
			return { enabled, tabs: tabs.map((tab) => tab.key), active };
		},
	};
}

describe("standalone layout across restarts", () => {
	beforeEach(() => localStorage.clear());

	it("brings each session back in the layout it was left in", async () => {
		const before = await launch();
		before.openSession("a");
		before.enter("file");
		before.enter("browser");
		before.openSession("b");
		before.enter("file");
		before.exit();

		const after = await launch();
		after.openSession("a");
		expect(after.view()).toEqual({ enabled: true, tabs: ["file", "browser"], active: "browser" });
		after.openSession("b");
		expect(after.view().enabled).toBe(false);
		after.openSession("new");
		expect(after.view().enabled).toBe(false);
	});

	it("starts in the split layout when the stored record is unreadable", async () => {
		for (const stored of [
			"{",
			"[]",
			JSON.stringify({ schemaVersion: 1, scopes: [null, { scope: "a", enabled: true }] }),
		]) {
			localStorage.setItem("astravia-standalone-activity", stored);
			const app = await launch();
			app.openSession("a");
			expect(app.view().enabled).toBe(false);
		}
	});

	it("reorders and closes all tabs while staying in standalone mode", async () => {
		const app = await launch();
		app.openSession("a");
		app.enter("file");
		app.enter("browser");
		app.store.set(app.atoms.reorderStandaloneActivityTabsAtom, ["browser", "file"]);
		expect(app.view()).toEqual({ enabled: true, tabs: ["browser", "file"], active: "browser" });

		app.store.set(app.atoms.closeAllStandaloneActivityTabsAtom);
		expect(app.view()).toEqual({ enabled: true, tabs: [], active: null });
	});

	it("closing the active tab falls back to its left neighbour or the conversation", async () => {
		const app = await launch();
		app.openSession("a");
		app.enter("file");
		app.enter("browser");
		app.store.set(app.atoms.closeStandaloneActivityTabAtom, "browser");
		expect(app.view()).toEqual({ enabled: true, tabs: ["file"], active: "file" });
		app.store.set(app.atoms.closeStandaloneActivityTabAtom, "file");
		expect(app.view()).toEqual({ enabled: true, tabs: [], active: null });
	});

	it("returns to the session tab while keeping opened tabs and layout", async () => {
		const app = await launch();
		app.openSession("a");
		app.enter("file");
		app.enter("browser");
		app.store.set(app.atoms.showSessionTabAtom, "a");
		expect(app.view()).toEqual({ enabled: true, tabs: ["file", "browser"], active: null });
		// 再次切回原会话时不会恢复上次停留的面板标签。
		app.store.set(app.atoms.showSessionTabAtom, "a");
		expect(app.view()).toEqual({ enabled: true, tabs: ["file", "browser"], active: null });
	});
});

describe("default session layout", () => {
	beforeEach(() => localStorage.clear());

	it("applies to sessions the user never switched and survives a restart", async () => {
		const before = await launch();
		before.openSession("switched");
		before.enter("file");
		before.exit();
		before.setDefault("standalone");

		const after = await launch();
		after.openSession("untouched");
		expect(after.view()).toEqual({ enabled: true, tabs: [], active: null });
		after.openSession("switched");
		expect(after.view().enabled).toBe(false);
	});

	it("lets a session leave the default standalone layout", async () => {
		const app = await launch();
		app.setDefault("standalone");
		app.openSession("a");
		app.exit();
		expect(app.view().enabled).toBe(false);
	});
});

describe("new-session page layout", () => {
	beforeEach(() => localStorage.clear());

	it("moves to the created session and leaves the next new session on the default", async () => {
		const app = await launch();
		app.openSession("new:/project");
		app.enter("browser");
		app.showNewSession("new:/project");
		app.claim("new:/project", "/sessions/a.jsonl");

		app.openSession("/sessions/a.jsonl");
		expect(app.view()).toEqual({ enabled: true, tabs: ["browser"], active: null });
		app.openSession("new:/project");
		expect(app.view().enabled).toBe(false);
	});

	it("is not remembered across restarts", async () => {
		const before = await launch();
		before.openSession("new:/project");
		before.enter("browser");

		const after = await launch();
		after.openSession("new:/project");
		expect(after.view().enabled).toBe(false);
	});
});
