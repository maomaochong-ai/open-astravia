// @vitest-environment jsdom
import {
	type FilePreviewContext,
	type FsEntry,
	expandedDirsAtom,
	fileTreeCacheAtom,
	inlineFilePreviewAtom,
	inlineFilePreviewContextReadonlyAtom,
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
}

function treeProps(tree: unknown): FileTreeLikeProps {
	if (!isValidElement(tree)) throw new Error("expected a FileTree element");
	return (tree as ReactElement<FileTreeLikeProps>).props;
}

function previewContext(): FilePreviewContext | null {
	return getDefaultStore().get(inlineFilePreviewContextReadonlyAtom);
}

function previewedPath(): string | null {
	const ctx = previewContext();
	return ctx ? (ctx.items[ctx.index]?.path ?? null) : null;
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

	it("点第三个文件，预览就开在它身上，同级列表按目录顺序给出", async () => {
		const { tree } = await mountPanel();

		clickEntry(tree(), entry("gamma.md", GAMMA));

		const ctx = previewContext();
		expect(ctx).not.toBeNull();
		if (!ctx) return;
		expect(ctx.items.map((item) => item.path)).toEqual([ALPHA, BETA, GAMMA]);
		expect(ctx.items[ctx.index]?.path).toBe(GAMMA);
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
