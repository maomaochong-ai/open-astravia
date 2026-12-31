// @vitest-environment jsdom
import { i18n, initI18n } from "@shared/i18n";
import { DEFAULT_FILE_EXPLORER_PREFERENCES } from "@shared/lib/file-explorer-preferences";
import {
	clearFileExplorerRevealRequestAtom,
	expandedDirsAtom,
	fileExplorerPreferencesAtom,
	fileExplorerRevealRequestAtom,
	fileTreeCacheAtom,
	type FsEntry,
} from "@shared/store/atoms";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FilesPanel } from "../components/FilesPanel";

/**
 * 刷新按钮必须把文件树重新读一遍：根目录与已展开的子目录都要更新，
 * 否则用户看到外部改动后点刷新，展开着的目录仍是旧内容。
 */

vi.mock("react-virtuoso", async () => {
	const React = await import("react");
	type VirtuosoProps = {
		readonly data: readonly { readonly key: string }[];
		readonly itemContent: (index: number, item: { readonly key: string }) => ReactNode;
		readonly computeItemKey?: (index: number, item: { readonly key: string }) => string;
	};
	return {
		Virtuoso: React.forwardRef(function VirtuosoMock(props: VirtuosoProps, ref) {
			React.useImperativeHandle(ref, () => ({ scrollIntoView: () => {}, scrollToIndex: () => {} }));
			return (
				<>
					{props.data.map((item, index) => (
						<div key={props.computeItemKey?.(index, item) ?? item.key}>{props.itemContent(index, item)}</div>
					))}
				</>
			);
		}),
	};
});

vi.mock("../services/rasterize-app-file-icon", () => ({
	cacheAppFileDragIcons: async () => {},
}));

const ROOT = "/ws";
const SRC = `${ROOT}/src`;
const noop = (): void => {};

function entry(name: string, path: string, isDirectory: boolean): FsEntry {
	return { name, path, isDirectory, size: 0, modifiedAt: 0 };
}

let directories: Record<string, FsEntry[]>;

function resetDirectories(): void {
	directories = {
		[ROOT]: [entry("src", SRC, true), entry("README.md", `${ROOT}/README.md`, false)],
		[SRC]: [entry("main.ts", `${SRC}/main.ts`, false)],
	};
}

beforeEach(async () => {
	HTMLElement.prototype.hasPointerCapture = () => false;
	HTMLElement.prototype.scrollIntoView = noop;
	localStorage.clear();
	resetDirectories();
	const store = getDefaultStore();
	store.set(fileExplorerPreferencesAtom, DEFAULT_FILE_EXPLORER_PREFERENCES);
	store.set(fileTreeCacheAtom, new Map());
	store.set(expandedDirsAtom, new Set());
	const pending = store.get(fileExplorerRevealRequestAtom);
	if (pending) store.set(clearFileExplorerRevealRequestAtom, pending.id);
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			fs: {
				readDir: vi.fn(async (path: string) => directories[path] ?? []),
				watchDir: vi.fn(async () => {}),
				unwatchDir: vi.fn(async () => {}),
				onDirChanged: vi.fn(() => noop),
			},
		},
	});
	initI18n();
	await i18n.changeLanguage("en");
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("文件树刷新按钮", () => {
	it("点击刷新会重新读取根目录与已展开的子目录", async () => {
		render(<FilesPanel cwd={ROOT} onOpenFile={noop} />);
		await screen.findByText("README.md");
		fireEvent.click(screen.getByText("src"));
		await screen.findByText("main.ts");

		// 磁盘上的内容在两次读盘之间发生变化。
		directories[ROOT] = [...directories[ROOT], entry("CHANGELOG.md", `${ROOT}/CHANGELOG.md`, false)];
		directories[SRC] = [...directories[SRC], entry("extra.ts", `${SRC}/extra.ts`, false)];

		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
		});

		expect(await screen.findByText("CHANGELOG.md")).toBeTruthy();
		expect(await screen.findByText("extra.ts")).toBeTruthy();
		expect(screen.getByText("main.ts")).toBeTruthy();
	});

	it("刷新会丢弃已折叠目录的旧缓存，重新展开时读取最新内容", async () => {
		render(<FilesPanel cwd={ROOT} onOpenFile={noop} />);
		await screen.findByText("README.md");
		fireEvent.click(screen.getByText("src"));
		await screen.findByText("main.ts");
		// 折叠后缓存仍留着旧目录内容。
		fireEvent.click(screen.getByText("src"));
		await waitFor(() => expect(screen.queryByText("main.ts")).toBeNull());

		directories[SRC] = [...directories[SRC], entry("after-collapse.ts", `${SRC}/after-collapse.ts`, false)];
		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
		});

		fireEvent.click(screen.getByText("src"));
		expect(await screen.findByText("after-collapse.ts")).toBeTruthy();
	});

	it("刷新时旧读取晚到不会覆盖重新读取的新内容", async () => {
		let releaseSlowRead: ((entries: FsEntry[]) => void) | null = null;
		let readCount = 0;
		const readDir = vi.fn(async (path: string) => {
			readCount += 1;
			if (readCount === 1) {
				return new Promise<FsEntry[]>((resolve) => {
					releaseSlowRead = resolve;
				});
			}
			return directories[path] ?? [];
		});
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: {
				fs: {
					readDir,
					watchDir: vi.fn(async () => {}),
					unwatchDir: vi.fn(async () => {}),
					onDirChanged: vi.fn(() => noop),
				},
			},
		});

		render(<FilesPanel cwd={ROOT} onOpenFile={noop} />);
		await waitFor(() => expect(readCount).toBe(1));

		// 首次读取还没回来，磁盘上已经有新文件，此时点刷新。
		directories[ROOT] = [...directories[ROOT], entry("EARLY.md", `${ROOT}/EARLY.md`, false)];
		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
		});
		expect(await screen.findByText("EARLY.md")).toBeTruthy();

		// 更早那次读取此刻才返回旧内容，必须被忽略。
		await act(async () => {
			releaseSlowRead?.([]);
			await Promise.resolve();
		});
		expect(screen.getByText("EARLY.md")).toBeTruthy();
	});
});
