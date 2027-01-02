/**
 * @vitest-environment jsdom
 */
import { createStore } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	filePreviewAtom,
	filePreviewContextReadonlyAtom,
	inlineFilePreviewAtom,
	inlineFilePreviewContextReadonlyAtom,
	openFileInActivityWorkspaceAtom,
	openFilePreviewTabAtom,
	openInlineFilePreviewAtom,
	openReferencedFileAtom,
} from "./file-preview-atoms";
import {
	standaloneActivityByScopeAtom,
	standaloneActivityHostAtom,
	standaloneActivityViewAtom,
	standaloneAddableTabsAtom,
} from "./standalone-activity-atoms";

const source = "/docs/guide.md";
const referenced = "/docs/other.md";

describe("openFileInActivityWorkspaceAtom", () => {
	it("switches to the file tab in standalone mode and keeps the file preview", () => {
		const store = createStore();
		store.set(standaloneActivityHostAtom, {
			scope: "session-a",
			workspaceId: "/project",
			tabs: [{ key: "file", label: "Files" }],
			offBar: [],
		});
		store.set(
			standaloneActivityByScopeAtom,
			new Map([["session-a", { enabled: true, keys: ["file"], active: null }]]),
		);

		store.set(openFileInActivityWorkspaceAtom, { workspaceId: "/project", path: "/project/待办清单.md" });

		expect(store.get(standaloneActivityViewAtom).active).toBe("file");
		expect(store.get(inlineFilePreviewContextReadonlyAtom)).toEqual({
			items: [{ name: "待办清单.md", path: "/project/待办清单.md" }],
			index: 0,
		});
	});
});

describe("openFilePreviewTabAtom", () => {
	it("opens the preview tab on the standalone tab bar and focuses it instead of leaving it in the plus menu", () => {
		const store = createStore();
		const workspaceId = "/project";
		const tabKey = "file-preview:/project/a.ts";
		store.set(standaloneActivityHostAtom, {
			scope: "session-a",
			workspaceId,
			tabs: [
				{ key: "file", label: "Files" },
				{ key: tabKey, label: "a.ts" },
			],
			offBar: [],
		});
		store.set(
			standaloneActivityByScopeAtom,
			new Map([["session-a", { enabled: true, keys: ["file"], active: "file" }]]),
		);

		store.set(openFilePreviewTabAtom, { workspaceId, path: "/project/a.ts", name: "a.ts" });

		expect(store.get(standaloneActivityViewAtom).tabs.map((tab) => tab.key)).toEqual(["file", tabKey]);
		expect(store.get(standaloneActivityViewAtom).active).toBe(tabKey);
		expect(store.get(standaloneAddableTabsAtom).map((tab) => tab.key)).not.toContain(tabKey);
	});
});

describe("openReferencedFileAtom", () => {
	it("swaps the inline preview when that is the surface showing the source document", () => {
		const store = createStore();
		store.set(inlineFilePreviewAtom, { name: "guide.md", path: source });
		store.set(filePreviewAtom, { name: "shot.png", path: "/shots/shot.png" });

		store.set(openReferencedFileAtom, { from: source, path: referenced });

		expect(store.get(inlineFilePreviewContextReadonlyAtom)).toEqual({
			items: [{ name: "other.md", path: referenced }],
			index: 0,
		});
		expect(store.get(filePreviewContextReadonlyAtom)).toEqual({
			items: [{ name: "shot.png", path: "/shots/shot.png" }],
			index: 0,
		});
	});

	it("swaps the modal preview rather than opening a second surface", () => {
		const store = createStore();
		store.set(filePreviewAtom, { name: "guide.md", path: source });

		store.set(openReferencedFileAtom, { from: source, path: referenced });

		expect(store.get(filePreviewContextReadonlyAtom)).toEqual({
			items: [{ name: "other.md", path: referenced }],
			index: 0,
		});
		expect(store.get(inlineFilePreviewContextReadonlyAtom)).toBeNull();
	});

	it("opens the inline preview when neither surface is showing the source", () => {
		const store = createStore();

		store.set(openReferencedFileAtom, { from: source, path: referenced });

		expect(store.get(inlineFilePreviewContextReadonlyAtom)).toEqual({
			items: [{ name: "other.md", path: referenced }],
			index: 0,
		});
	});

	// The document a preview renders can be reopened after a reload; clearing the surface must
	// not turn a stale reference into a fresh preview of an unrelated file.
	it("keeps the source identity, so a reference from a different document does not hijack the surface", () => {
		const store = createStore();
		store.set(inlineFilePreviewAtom, { name: "guide.md", path: source });
		store.set(openInlineFilePreviewAtom, { name: "unrelated.md", path: "/docs/unrelated.md" });

		store.set(openReferencedFileAtom, { from: source, path: referenced });

		expect(store.get(inlineFilePreviewContextReadonlyAtom)).toEqual({
			items: [{ name: "other.md", path: referenced }],
			index: 0,
		});
	});
});

/**
 * 打开/关闭内嵌预览只动文件卡的临时宽度：用户自己拖出来的面板宽度、以及它落盘的记录都不该变。
 * 以前点一下文件就把全局宽度改成「拉满」并落盘，关掉又改回默认，面板宽度会被来回拽动。
 */
describe("内嵌预览的宽度", () => {
	function installStorage(): void {
		const store = new Map<string, string>();
		vi.stubGlobal("localStorage", {
			clear: () => store.clear(),
			getItem: (key: string) => store.get(key) ?? null,
			removeItem: (key: string) => void store.delete(key),
			setItem: (key: string, value: string) => void store.set(key, value),
		});
	}

	beforeEach(() => {
		installStorage();
		Object.defineProperty(window, "innerWidth", { configurable: true, value: 1200, writable: true });
	});

	async function panel() {
		vi.resetModules();
		const activity = await import("./activity-atoms");
		const preview = await import("./file-preview-atoms");
		const store = createStore();
		store.set(activity.setActivityPanelWidthTabAtom, "file");
		store.set(activity.activityPanelWidthAtom, 360);
		return { activity, preview, store, width: () => store.get(activity.activityPanelWidthAtom) };
	}

	it("点开预览只把文件卡拉到预览阈值，关掉后回到用户自己定的宽度", async () => {
		const { activity, preview, store, width } = await panel();
		expect(width()).toBe(360);

		store.set(preview.openInlineFilePreviewAtom, { name: "a.ts", path: "/p/a.ts" });
		expect(width()).toBe(activity.ACTIVITY_PANEL_PREVIEW_MIN_WIDTH);

		// 切走再切回来时必须还是用户宽度：临时宽度不落盘。
		store.set(activity.setActivityPanelWidthTabAtom, "todo");
		store.set(activity.setActivityPanelWidthTabAtom, "file");
		expect(width()).toBe(360);

		store.set(preview.openInlineFilePreviewAtom, { name: "a.ts", path: "/p/a.ts" });
		store.set(preview.closeInlineFilePreviewAtom);
		expect(width()).toBe(360);
	});

	it("面板已经够宽时点开预览不再动宽度，避免目录树被来回拽动", async () => {
		const { activity, preview, store, width } = await panel();
		store.set(activity.activityPanelWidthAtom, 700);
		expect(width()).toBe(700);

		store.set(preview.openInlineFilePreviewAtom, { name: "a.ts", path: "/p/a.ts" });
		expect(width()).toBe(700);
	});

	it("restore keeps a preview that was already opened in the current workspace", async () => {
		const { preview, store } = await panel();
		store.set(preview.openInlineFilePreviewAtom, { name: "old.ts", path: "/p/old.ts" });
		store.set(preview.rememberInlineFilePreviewAtom, "/p");
		expect(store.get(preview.inlineFilePreviewContextReadonlyAtom)).toBeNull();

		// 聊天里刚点开的文件先写入全局预览，切回工作区时旧记忆不能把它顶掉。
		store.set(preview.openInlineFilePreviewAtom, { name: "new.ts", path: "/p/new.ts" });
		store.set(preview.restoreInlineFilePreviewAtom, "/p");

		expect(store.get(preview.inlineFilePreviewContextReadonlyAtom)).toEqual({
			items: [{ name: "new.ts", path: "/p/new.ts" }],
			index: 0,
		});
	});

	it("restore brings back the preview remembered when leaving a workspace", async () => {
		const { preview, store, width } = await panel();
		store.set(preview.openInlineFilePreviewAtom, { name: "old.ts", path: "/p/old.ts" });
		store.set(preview.rememberInlineFilePreviewAtom, "/p");
		expect(store.get(preview.inlineFilePreviewContextReadonlyAtom)).toBeNull();
		expect(width()).toBe(360);

		store.set(preview.restoreInlineFilePreviewAtom, "/p");
		expect(store.get(preview.inlineFilePreviewContextReadonlyAtom)).toEqual({
			items: [{ name: "old.ts", path: "/p/old.ts" }],
			index: 0,
		});
	});

	it("用户把面板拖宽到阈值以上时，关掉预览仍会收回默认宽度（否则宽度驱动会立刻重开）", async () => {
		const { activity, preview, store, width } = await panel();
		store.set(activity.setActivityPanelWidthTabAtom, "file");
		store.set(preview.openInlineFilePreviewAtom, { name: "a.ts", path: "/p/a.ts" });
		// 用户亲手拖动压过临时宽度。
		store.set(activity.activityPanelWidthAtom, 700);
		expect(width()).toBe(700);

		store.set(preview.closeInlineFilePreviewAtom);
		expect(width()).toBe(activity.ACTIVITY_PANEL_DEFAULT_WIDTH);
	});
});

/**
 * 文件 tab 的生命周期与预览记忆都在 store 里：
 * 进入 cwd / 全部离场 / 默认预览都要以 store 的实时状态为准，不能依赖组件渲染闭包或模块级计数。
 */
describe("内嵌预览的跨标签记忆", () => {
	async function memory() {
		vi.resetModules();
		const activity = await import("./activity-atoms");
		const preview = await import("./file-preview-atoms");
		const store = createStore();
		store.set(activity.setActivityPanelWidthTabAtom, "file");
		return { preview, store };
	}

	it("restore reports whether it restored a remembered preview", async () => {
		const { preview, store } = await memory();
		store.set(preview.openInlineFilePreviewAtom, { name: "a.ts", path: "/p/a.ts" });
		store.set(preview.rememberInlineFilePreviewAtom, "/p");
		expect(store.set(preview.restoreInlineFilePreviewAtom, "/p")).toBe(true);
		expect(store.set(preview.restoreInlineFilePreviewAtom, "/p")).toBe(false);
	});

	it("entering a cwd keeps a newer preview that was already opened", async () => {
		const { preview, store } = await memory();
		store.set(preview.openInlineFilePreviewAtom, { name: "old.ts", path: "/p/old.ts" });
		store.set(preview.rememberInlineFilePreviewAtom, "/p");
		store.set(preview.openInlineFilePreviewAtom, { name: "new.ts", path: "/p/new.ts" });

		expect(store.set(preview.enterFileTabPreviewAtom, "/p")).toBe(false);
		expect(store.get(preview.inlineFilePreviewContextReadonlyAtom)?.items[0]?.path).toBe("/p/new.ts");
	});

	it("remembers the previous cwd's preview when the file tab switches workspace", async () => {
		const { preview, store } = await memory();
		store.set(preview.enterFileTabPreviewAtom, "/a");
		store.set(preview.openInlineFilePreviewAtom, { name: "a.ts", path: "/a/a.ts" });

		expect(store.set(preview.enterFileTabPreviewAtom, "/b")).toBe(false);
		expect(store.get(preview.inlineFilePreviewContextReadonlyAtom)).toBeNull();

		expect(store.set(preview.enterFileTabPreviewAtom, "/a")).toBe(true);
		expect(store.get(preview.inlineFilePreviewContextReadonlyAtom)?.items[0]?.path).toBe("/a/a.ts");
	});

	it("only collapses the preview after the last file tab leaves", async () => {
		const { preview, store } = await memory();
		store.set(preview.enterFileTabPreviewAtom, "/p");
		store.set(preview.retainFileTabPreviewAtom);
		store.set(preview.retainFileTabPreviewAtom);
		store.set(preview.openInlineFilePreviewAtom, { name: "a.ts", path: "/p/a.ts" });

		expect(store.set(preview.releaseFileTabPreviewAtom)).toBe(1);
		store.set(preview.finalizeFileTabPreviewAtom, "/p");
		expect(store.get(preview.inlineFilePreviewAtom)?.path).toBe("/p/a.ts");

		expect(store.set(preview.releaseFileTabPreviewAtom)).toBe(0);
		store.set(preview.finalizeFileTabPreviewAtom, "/p");
		expect(store.get(preview.inlineFilePreviewAtom)).toBeNull();

		expect(store.set(preview.enterFileTabPreviewAtom, "/p")).toBe(true);
		expect(store.get(preview.inlineFilePreviewAtom)?.path).toBe("/p/a.ts");
	});

	it("default preview never overwrites a live or a remembered preview", async () => {
		const { preview, store } = await memory();
		const ctx = { items: [{ name: "root.ts", path: "/p/root.ts" }], index: 0 };

		store.set(preview.openInlineFilePreviewAtom, { name: "old.ts", path: "/p/old.ts" });
		store.set(preview.rememberInlineFilePreviewAtom, "/p");
		expect(store.set(preview.openDefaultInlineFilePreviewAtom, { cwd: "/p", ctx })).toBe(false);
		expect(store.get(preview.inlineFilePreviewAtom)).toBeNull();

		store.set(preview.openInlineFilePreviewAtom, { name: "new.ts", path: "/p/new.ts" });
		expect(store.set(preview.openDefaultInlineFilePreviewAtom, { cwd: "/p", ctx })).toBe(false);
		expect(store.get(preview.inlineFilePreviewAtom)?.path).toBe("/p/new.ts");

		store.set(preview.closeInlineFilePreviewAtom);
		store.set(preview.forgetInlineFilePreviewAtom, "/p");
		expect(store.set(preview.openDefaultInlineFilePreviewAtom, { cwd: "/p", ctx })).toBe(true);
		expect(store.get(preview.inlineFilePreviewAtom)?.path).toBe("/p/root.ts");
	});
});
