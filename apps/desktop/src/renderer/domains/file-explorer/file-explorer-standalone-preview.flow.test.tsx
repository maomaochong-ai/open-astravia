// @vitest-environment jsdom
import { useFileTabContentModel } from "@domains/activity-panel/hooks/useFileTabContentModel";
import { i18n, initI18n } from "@shared/i18n";
import { DEFAULT_FILE_EXPLORER_PREFERENCES } from "@shared/lib/file-explorer-preferences";
import {
	clearFileExplorerRevealRequestAtom,
	expandedDirsAtom,
	fileExplorerPreferencesAtom,
	fileExplorerRevealRequestAtom,
	fileTreeCacheAtom,
	type FsEntry,
	inlineFilePreviewAtom,
	openInlineFilePreviewAtom,
	setActivityPanelWidthTabAtom,
} from "@shared/store/atoms";
import {
	standaloneActivityByScopeAtom,
	standaloneActivityHostAtom,
} from "@shared/store/standalone-activity-atoms";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FilesPanel } from "./components/FilesPanel";

/**
 * 独立模式下文件 tab 占满主内容区，不受右侧停靠面板宽度阈值限制：
 * 文件树展开/点开文件后，右侧预览必须直接出现。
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

vi.mock("./services/rasterize-app-file-icon", () => ({
	cacheAppFileDragIcons: async () => {},
}));

const ROOT = "/ws";
const SRC = `${ROOT}/src`;
const README = `${ROOT}/README.md`;
const MAIN = `${SRC}/main.ts`;
const noop = (): void => {};

function entry(name: string, path: string, isDirectory: boolean): FsEntry {
	return { name, path, isDirectory, size: 0, modifiedAt: 0 };
}

const DIRECTORIES: Record<string, FsEntry[]> = {
	[ROOT]: [entry("src", SRC, true), entry("README.md", README, false)],
	[SRC]: [entry("main.ts", MAIN, false)],
};

function FileTabProbe() {
	const model = useFileTabContentModel(ROOT);
	return (
		<output
			aria-label="file-tab-preview"
			data-show-preview={String(model.showPreview)}
			data-preview-path={model.previewPath ?? ""}
			data-preview-mounted={String(model.previewMounted)}
		/>
	);
}

function createStandaloneFileStore(prefillRootCache: boolean) {
	const store = createStore();
	store.set(fileExplorerPreferencesAtom, DEFAULT_FILE_EXPLORER_PREFERENCES);
	store.set(
		fileTreeCacheAtom,
		prefillRootCache ? new Map([[ROOT, DIRECTORIES[ROOT]], [SRC, DIRECTORIES[SRC]]]) : new Map(),
	);
	store.set(expandedDirsAtom, prefillRootCache ? new Set([SRC]) : new Set());
	store.set(inlineFilePreviewAtom, null);
	const pending = store.get(fileExplorerRevealRequestAtom);
	if (pending) store.set(clearFileExplorerRevealRequestAtom, pending.id);
	store.set(setActivityPanelWidthTabAtom, "file");
	store.set(standaloneActivityHostAtom, {
		scope: "session-1",
		workspaceId: ROOT,
		tabs: [{ key: "file", label: "Files" }],
		offBar: [],
	});
	store.set(
		standaloneActivityByScopeAtom,
		new Map([["session-1", { enabled: true, keys: ["file"], active: "file" }]]),
	);
	return store;
}

beforeEach(async () => {
	HTMLElement.prototype.hasPointerCapture = () => false;
	HTMLElement.prototype.scrollIntoView = noop;
	localStorage.clear();
	Object.defineProperty(window, "innerWidth", { configurable: true, value: 1024 });
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			fs: {
				readDir: vi.fn(async (path: string) => DIRECTORIES[path] ?? []),
				watchDir: vi.fn(async () => {}),
				unwatchDir: vi.fn(async () => {}),
				onDirChanged: vi.fn(() => noop),
			},
		},
	});
	initI18n();
	await i18n.changeLanguage("en");
});

afterEach(() => cleanup());

describe("独立模式下的文件树预览", () => {
	it("文件树展开后自动出现预览，点开子目录文件后切换到该文件", async () => {
		const store = createStore();
		store.set(fileExplorerPreferencesAtom, DEFAULT_FILE_EXPLORER_PREFERENCES);
		store.set(fileTreeCacheAtom, new Map());
		store.set(expandedDirsAtom, new Set());
		store.set(inlineFilePreviewAtom, null);
		const pending = store.get(fileExplorerRevealRequestAtom);
		if (pending) store.set(clearFileExplorerRevealRequestAtom, pending.id);
		store.set(setActivityPanelWidthTabAtom, "file");
		// 停靠面板宽度默认 360，低于 520 的预览阈值；独立模式仍应展示预览。
		store.set(standaloneActivityHostAtom, {
			scope: "session-1",
			workspaceId: ROOT,
			tabs: [{ key: "file", label: "Files" }],
			offBar: [],
		});
		store.set(
			standaloneActivityByScopeAtom,
			new Map([["session-1", { enabled: true, keys: ["file"], active: "file" }]]),
		);

		render(
			<Provider store={store}>
				<FilesPanel cwd={ROOT} />
				<FileTabProbe />
			</Provider>,
		);

		const output = () => screen.getByLabelText("file-tab-preview");
		await screen.findByText("README.md");
		await waitFor(() => expect(output().dataset.showPreview).toBe("true"));
		expect(output().dataset.previewPath).toBe(README);

		fireEvent.click(screen.getByText("src"));
		await screen.findByText("main.ts");
		await act(async () => {
			fireEvent.click(screen.getByText("main.ts"));
		});

		await waitFor(() => expect(output().dataset.previewPath).toBe(MAIN));
		expect(output().dataset.showPreview).toBe("true");
	});

	// 切走文件标签（文件 tab 卸载）再切回时，共享的根目录缓存还在：
	// 文件树的默认自动预览不能抢在恢复之前把上次打开的 main.ts 顶成根目录第一个文件。
	it("切走文件标签后再切回：根目录缓存仍在时恢复上次预览而不是根目录第一个文件", async () => {
		const store = createStandaloneFileStore(true);
		const view = render(
			<Provider store={store}>
				<FilesPanel cwd={ROOT} />
				<FileTabProbe />
			</Provider>,
		);
		await screen.findByText("main.ts");
		await act(async () => {
			fireEvent.click(screen.getByText("main.ts"));
		});
		await waitFor(() => expect(screen.getByLabelText("file-tab-preview").dataset.previewPath).toBe(MAIN));

		// 切到「对话」：文件标签离场，预览按 cwd 记下并收起。
		view.unmount();
		await act(async () => {});
		expect(store.get(inlineFilePreviewAtom)).toBeNull();

		// 切回「文件」：恢复上次打开的 main.ts，并且直接挂载预览内容，不先空出预览区。
		render(
			<Provider store={store}>
				<FilesPanel cwd={ROOT} />
				<FileTabProbe />
			</Provider>,
		);
		await act(async () => {});
		const probe = screen.getByLabelText("file-tab-preview");
		expect(probe.dataset.showPreview).toBe("true");
		expect(probe.dataset.previewPath).toBe(MAIN);
		expect(probe.dataset.previewMounted).toBe("true");
	});

	// 聊天里先点开的文件写入全局预览，文件标签随后才挂载：新预览优先于旧记忆，
	// 默认自动预览也不能覆盖它；已有预览时直接挂载内容。
	it("聊天里先点开的预览在文件标签随后挂载时优先于旧记忆并直接挂载", async () => {
		const store = createStandaloneFileStore(true);
		const first = render(
			<Provider store={store}>
				<FilesPanel cwd={ROOT} />
				<FileTabProbe />
			</Provider>,
		);
		await waitFor(() => expect(store.get(inlineFilePreviewAtom)?.path).toBe(README));
		first.unmount();
		await act(async () => {});
		expect(store.get(inlineFilePreviewAtom)).toBeNull();

		store.set(openInlineFilePreviewAtom, { name: "main.ts", path: MAIN });
		render(
			<Provider store={store}>
				<FilesPanel cwd={ROOT} />
				<FileTabProbe />
			</Provider>,
		);
		const probe = screen.getByLabelText("file-tab-preview");
		expect(probe.dataset.showPreview).toBe("true");
		expect(probe.dataset.previewPath).toBe(MAIN);
		expect(probe.dataset.previewMounted).toBe("true");
	});
});
