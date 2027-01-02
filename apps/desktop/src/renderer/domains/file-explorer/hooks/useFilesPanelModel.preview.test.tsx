// @vitest-environment jsdom
import {
	activityPanelOpenAtom,
	activityPanelTabByProjectAtom,
	type FsEntry,
	expandedDirsAtom,
	FILE_PREVIEW_TAB_PREFIX,
	filePreviewTabsByWorkspaceAtom,
	fileTreeCacheAtom,
	inlineFilePreviewAtom,
	syncActivityPanelPreviewAvailabilityAtom,
} from "@shared/store/atoms";
import { act, renderHook, waitFor } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { type ReactElement, isValidElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useFilesPanelModel } from "./useFilesPanelModel";

/**
 * 点开文件的落点：文件树里的每一次「激活」（鼠标点、Enter）都必须把预览开到被点的那一个，
 * 目录重新读取、以及拿陈旧行去点的时候也不能换成同级的第一个文件。
 */

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key, i18n: { language: "zh" } }),
}));

// 图标光栅化依赖 CSSOM / Image，jsdom 里没有；与预览落点无关，直接置空。
vi.mock("../services/rasterize-app-file-icon", () => ({
	cacheAppFileDragIcons: async () => {},
}));

const ROOT = "/ws";

function entry(name: string, path: string, isDirectory = false): FsEntry {
	return { name, path, isDirectory, size: 0, modifiedAt: 0 };
}

const SRC = `${ROOT}/src`;
const ALPHA = `${ROOT}/alpha.md`;
const BETA = `${ROOT}/beta.md`;
const GAMMA = `${ROOT}/gamma.md`;

let directories: Record<string, FsEntry[]>;

function resetDirectories(): void {
	directories = {
		[ROOT]: [entry("src", SRC, true), entry("alpha.md", ALPHA), entry("beta.md", BETA), entry("gamma.md", GAMMA)],
		[SRC]: [entry("main.ts", `${SRC}/main.ts`)],
	};
}

interface FileTreeLikeProps {
	expandedDirs: Set<string>;
	selectedPaths: Set<string>;
	focusedPath: string | null;
	creatingEntry: unknown;
	cache: ReadonlyMap<string, FsEntry[]>;
	onSelectEntry: (entry: FsEntry, options: { toggle: boolean; range: boolean; activate: boolean }) => void;
	onToggleDir: (path: string) => void;
	onRename: (oldPath: string, newName: string) => void;
	onFileMove: (srcPaths: readonly string[], destDir: string) => void;
	onContextMenu: (entry: FsEntry, x: number, y: number) => void;
}

function treeProps(tree: unknown): FileTreeLikeProps {
	if (!isValidElement(tree)) throw new Error("expected a FileTree element");
	return (tree as ReactElement<FileTreeLikeProps>).props;
}

function openedTabPaths(): string[] {
	return (getDefaultStore().get(filePreviewTabsByWorkspaceAtom).get(ROOT) ?? []).map((tab) => tab.path);
}

function activeTabKey(): string | undefined {
	return getDefaultStore().get(activityPanelTabByProjectAtom).get(ROOT);
}

function previewedPath(): string | null {
	const active = activeTabKey();
	if (active?.startsWith(FILE_PREVIEW_TAB_PREFIX)) return active.slice(FILE_PREVIEW_TAB_PREFIX.length);
	return getDefaultStore().get(inlineFilePreviewAtom)?.path ?? openedTabPaths().at(-1) ?? null;
}

/** 点一下树里的某一行（`activate` 即「打开」，与 FileTreeNodeView 的单击一致）。 */
function clickEntry(
	props: FileTreeLikeProps,
	target: FsEntry,
	options: { toggle?: boolean; range?: boolean } = {},
): void {
	act(() => {
		props.onSelectEntry(target, {
			toggle: options.toggle ?? false,
			range: options.range ?? false,
			activate: true,
		});
	});
}

async function mountPanel(): Promise<{ tree: () => FileTreeLikeProps; result: { current: { tree: unknown } } }> {
	const { result } = renderHook(() => useFilesPanelModel(ROOT));
	await waitFor(() => expect(treeProps(result.current.tree).cache.has(ROOT)).toBe(true));
	return { tree: () => treeProps(result.current.tree), result };
}

describe("点开文件时的预览落点", () => {
	beforeEach(() => {
		resetDirectories();
		const store = getDefaultStore();
		store.set(fileTreeCacheAtom, new Map());
		store.set(expandedDirsAtom, new Set());
		store.set(inlineFilePreviewAtom, null);
		store.set(filePreviewTabsByWorkspaceAtom, new Map());
		store.set(activityPanelTabByProjectAtom, new Map());
		store.set(activityPanelOpenAtom, false);
		window.astravia = {
			fs: {
				readDir: vi.fn(async (path: string) => directories[path] ?? []),
				watchDir: vi.fn(async () => {}),
				unwatchDir: vi.fn(async () => {}),
				onDirChanged: vi.fn(() => () => {}),
				rename: vi.fn(async (from: string, to: string) => {
					const name = to.slice(to.lastIndexOf("/") + 1);
					const parent = to.slice(0, to.lastIndexOf("/"));
					directories[parent] = (directories[parent] ?? []).map((item) =>
						item.path === from ? { ...item, name, path: to } : item,
					);
					if (directories[from]) {
						directories[to] = directories[from];
						delete directories[from];
					}
				}),
				move: vi.fn(async (srcPath: string, destDir: string) => {
					const name = srcPath.slice(srcPath.lastIndexOf("/") + 1);
					const parent = srcPath.slice(0, srcPath.lastIndexOf("/"));
					const moving = (directories[parent] ?? []).find((item) => item.path === srcPath);
					directories[parent] = (directories[parent] ?? []).filter((item) => item.path !== srcPath);
					if (moving) directories[destDir] = [...(directories[destDir] ?? []), { ...moving, path: `${destDir}/${name}` }];
				}),
			},
		} as unknown as typeof window.astravia;
	});

	it("文件右键菜单的「在标签页打开」把目标文件交给宿主回调", async () => {
		const onOpenInNewTab = vi.fn();
		const { result } = renderHook(() => useFilesPanelModel(ROOT, { onOpenInNewTab }));
		await waitFor(() => expect(treeProps(result.current.tree).cache.has(ROOT)).toBe(true));

		act(() => {
			treeProps(result.current.tree).onContextMenu(entry("beta.md", BETA), 40, 60);
		});
		const menu = result.current.contextMenu;
		if (!isValidElement(menu)) throw new Error("expected a file context menu element");
		const openItem = (menu as ReactElement<{ onOpenInNewTab?: (target: FsEntry) => void }>).props.onOpenInNewTab;
		expect(openItem).toBeTypeOf("function");
		act(() => {
			openItem?.(entry("beta.md", BETA));
		});
		expect(onOpenInNewTab).toHaveBeenCalledWith(expect.objectContaining({ path: BETA }));
	});

	it("文件预览标签页的树挂载时不会改写默认文件树标签的内嵌预览", async () => {
		const { result } = renderHook(() =>
			useFilesPanelModel(ROOT, { focusPath: BETA, onOpenFile: vi.fn() }),
		);
		await waitFor(() => expect(treeProps(result.current.tree).cache.has(ROOT)).toBe(true));
		expect(getDefaultStore().get(inlineFilePreviewAtom)).toBeNull();
	});

	it("宽度驱动默认预览不会在有用户选区时自动抢选第一个文件", async () => {
		const { tree } = await mountPanel();
		// 只选中 gamma（不激活预览）：写树选区，但 previewCtx 仍为空。
		act(() => {
			tree().onSelectEntry(entry("gamma.md", GAMMA), { toggle: false, range: false, activate: false });
		});
		expect(tree().focusedPath).toBe(GAMMA);
		expect(getDefaultStore().get(inlineFilePreviewAtom)).toBeNull();

		// 面板跨过宽度阈值（previewAvailable 变 true）：宽度驱动的默认预览不应覆盖刚选的
		// 文件，也不应自动打开第一个文件。
		act(() => {
			getDefaultStore().set(syncActivityPanelPreviewAvailabilityAtom, 600);
		});

		expect(getDefaultStore().get(inlineFilePreviewAtom)).toBeNull();
		expect(tree().focusedPath).toBe(GAMMA);
	});

	it("点击文件默认在当前文件树标签内嵌预览，不再自动新开标签页", async () => {
		const { tree } = await mountPanel();

		clickEntry(tree(), entry("gamma.md", GAMMA));

		expect(previewedPath()).toBe(GAMMA);
		expect(openedTabPaths()).toEqual([]);
		expect(getDefaultStore().get(inlineFilePreviewAtom)?.path).toBe(GAMMA);
	});

	it("先后点击不同文件时在当前标签内切换内嵌预览", async () => {
		const { tree } = await mountPanel();

		clickEntry(tree(), entry("alpha.md", ALPHA));
		clickEntry(tree(), entry("beta.md", BETA));

		expect(previewedPath()).toBe(BETA);
		expect(openedTabPaths()).toEqual([]);
	});

	it("重复点击同一个文件不会产生重复标签页", async () => {
		const { tree } = await mountPanel();

		clickEntry(tree(), entry("beta.md", BETA));
		clickEntry(tree(), entry("alpha.md", ALPHA));
		clickEntry(tree(), entry("beta.md", BETA));

		expect(previewedPath()).toBe(BETA);
		expect(openedTabPaths()).toEqual([]);
	});

	it("预览标签页的树带上 focusPath 时会展开祖先目录并选中聚焦该文件", async () => {
		const { result } = renderHook(() => useFilesPanelModel(ROOT, { focusPath: `${SRC}/main.ts` }));
		await waitFor(() => expect(treeProps(result.current.tree).focusedPath).toBe(`${SRC}/main.ts`));
		const tree = treeProps(result.current.tree);
		expect(tree.expandedDirs.has(SRC)).toBe(true);
		expect([...tree.selectedPaths]).toEqual([`${SRC}/main.ts`]);
	});

	it("根目录已有缓存时，新开的预览标签仍选中并聚焦目标文件", async () => {
		// 从已加载的文件树右键新开预览标签：共享缓存里已经有所在目录，首帧 flatPaths 就包含目标。
		// 挂载时的选区重置不能把 layout 阶段刚定位好的选区清掉。
		const store = getDefaultStore();
		store.set(fileTreeCacheAtom, new Map([[ROOT, directories[ROOT] ?? []]]));
		const { result } = renderHook(() => useFilesPanelModel(ROOT, { focusPath: BETA }));
		await waitFor(() => expect(treeProps(result.current.tree).focusedPath).toBe(BETA));
		const tree = treeProps(result.current.tree);
		expect([...tree.selectedPaths]).toEqual([BETA]);
	});

	it("点开之后目录重新读取（watch/刷新），预览不会被换回第一个文件", async () => {
		const { tree } = await mountPanel();
		clickEntry(tree(), entry("beta.md", BETA));
		expect(previewedPath()).toBe(BETA);

		// 目录内容变化后重新读一遍：新数组、同样的文件与顺序。
		directories[ROOT] = [...(directories[ROOT] ?? [])];
		await act(async () => {
			await window.astravia.fs.readDir(ROOT);
		});
		const store = getDefaultStore();
		await act(async () => {
			store.set(fileTreeCacheAtom, new Map(store.get(fileTreeCacheAtom)));
		});

		expect(previewedPath()).toBe(BETA);
	});

	it("点一棵树上已经过期的行（同级列表里没有它），也打开被点的那一个文件", async () => {
		const { tree } = await mountPanel();

		// 该行还在界面上，但所在目录刚被重新读取过，列表里已经没有它了。
		clickEntry(tree(), entry("delta.md", `${ROOT}/delta.md`));

		expect(previewedPath()).toBe(`${ROOT}/delta.md`);
	});

	it("重命名被预览的文件后，预览跟到新路径", async () => {
		const { tree } = await mountPanel();
		clickEntry(tree(), entry("beta.md", BETA));
		expect(previewedPath()).toBe(BETA);

		await act(async () => {
			tree().onRename(BETA, "renamed.md");
		});

		await waitFor(() => expect(previewedPath()).toBe(`${ROOT}/renamed.md`));
	});

	it("把预览中的文件拖到别的目录后，预览跟到新路径", async () => {
		const { tree } = await mountPanel();
		clickEntry(tree(), entry("beta.md", BETA));
		expect(previewedPath()).toBe(BETA);

		act(() => {
			tree().onFileMove([BETA], SRC);
		});

		await waitFor(() => expect(previewedPath()).toBe(`${SRC}/beta.md`));
	});

	it("重命名已展开的目录后，它的缓存与展开状态跟到新路径", async () => {
		const { tree } = await mountPanel();
		await act(async () => {
			tree().onToggleDir(SRC);
		});
		await waitFor(() => expect(tree().cache.has(SRC)).toBe(true));
		expect(tree().expandedDirs.has(SRC)).toBe(true);

		await act(async () => {
			tree().onRename(SRC, "lib");
		});

		await waitFor(() => expect(tree().cache.has(`${ROOT}/lib`)).toBe(true));
		expect(tree().expandedDirs.has(`${ROOT}/lib`)).toBe(true);
		expect(tree().expandedDirs.has(SRC)).toBe(false);
		expect(tree().cache.has(SRC)).toBe(false);
		expect(tree().cache.get(`${ROOT}/lib`)?.map((item) => item.path)).toEqual([`${ROOT}/lib/main.ts`]);
	});
});
