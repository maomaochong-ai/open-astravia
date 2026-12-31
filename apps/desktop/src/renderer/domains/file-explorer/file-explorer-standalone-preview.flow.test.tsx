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
		/>
	);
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
});
