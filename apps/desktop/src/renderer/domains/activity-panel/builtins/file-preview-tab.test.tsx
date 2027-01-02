// @vitest-environment jsdom
import {
	activityPanelTabByProjectAtom,
	filePreviewTabRevealNonce,
	filePreviewTabRevealNonceAtom,
	filePreviewTabsByWorkspaceAtom,
	openFilePreviewTabAtom,
	remapFilePreviewTabsPathAtom,
} from "@shared/store/atoms";
import type { FileExplorerRevealRequest, FsEntry } from "@shared/store/atoms";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ActivityTabActivationContextProvider } from "../registry/activation-context";
import { ActivityPanelContextProvider } from "../registry/context";
import { createFilePreviewTabDefinition } from "./file-preview-tab";

vi.mock("@domains/file-explorer/components/FilesPanel", () => ({
	FilesPanel: ({
		cwd,
		focusPath,
		revealRequest,
		consumeGlobalRevealRequests,
		active,
		onOpenFile,
		onOpenInNewTab,
	}: {
		cwd?: string | null;
		focusPath?: string | null;
		revealRequest?: FileExplorerRevealRequest | null;
		consumeGlobalRevealRequests?: boolean;
		active?: boolean;
		onOpenFile?: (entry: FsEntry) => void;
		onOpenInNewTab?: (entry: FsEntry) => void;
	}) => (
		<div
			data-testid="files-panel"
			data-cwd={cwd ?? ""}
			data-focus={focusPath ?? ""}
			data-reveal={revealRequest?.path ?? ""}
			data-reveal-id={revealRequest ? String(revealRequest.id) : ""}
			data-consume-global={String(consumeGlobalRevealRequests !== false)}
			data-active={String(active === true)}
		>
			<button
				type="button"
				onClick={() =>
					onOpenFile?.({ name: "other.md", path: "/repo/src/other.md", isDirectory: false, size: 1, modifiedAt: 0 })
				}
			>
				open-other
			</button>
			<button
				type="button"
				onClick={() =>
					onOpenInNewTab?.({ name: "other.md", path: "/repo/src/other.md", isDirectory: false, size: 1, modifiedAt: 0 })
				}
			>
				menu-open-new-tab
			</button>
		</div>
	),
}));

vi.mock("@domains/file-preview/components/FilePreviewView", () => ({
	FilePreviewView: ({
		ctx,
		onClose,
		onLocate,
	}: {
		ctx: { items: Array<{ name: string; path?: string }> };
		onClose: () => void;
		onLocate?: (item: { name: string; path?: string }) => void;
	}) => (
		<div data-testid="file-preview">
			<span>{ctx.items[0]?.name}</span>
			<button type="button" onClick={onClose}>
				close
			</button>
			<button type="button" onClick={() => onLocate?.(ctx.items[0] ?? { name: "" })}>
				locate
			</button>
		</div>
	),
}));

vi.mock("@astravia-org/theme-ui/activity/FileTabContentView", () => ({
	FileTabContentView: ({
		showTree,
		showPreview,
		tree,
		preview,
	}: {
		showTree: boolean;
		showPreview: boolean;
		tree: React.ReactNode;
		preview: React.ReactNode;
	}) => (
		<div data-testid="file-tab-split" data-tree={String(showTree)} data-preview={String(showPreview)}>
			{tree}
			{preview}
		</div>
	),
}));

afterEach(cleanup);

function withPanelContext(workspaceId: string, cwd: string | null, children: ReactNode): JSX.Element {
	return (
		<ActivityPanelContextProvider
			value={{ workspace: { id: workspaceId, cwd, runtimeIds: [] }, knowledgeHistory: false }}
		>
			{children}
		</ActivityPanelContextProvider>
	);
}


describe("file preview tab", () => {
	it("shows its own file tree beside the preview, focuses the selected file, and can switch within the tab", () => {
		const store = createStore();
		const workspaceId = "workspace-1";
		const path = "/repo/src/main.ts";
		store.set(filePreviewTabsByWorkspaceAtom, new Map([[workspaceId, [{ path, name: "main.ts" }]]]));
		store.set(activityPanelTabByProjectAtom, new Map([[workspaceId, `file-preview:${path}`]]));
		const definition = createFilePreviewTabDefinition(workspaceId, { path, name: "main.ts" }, 0);
		const Component = definition.component;
		render(
			<Provider store={store}>
				<ActivityTabActivationContextProvider value>
					{withPanelContext(workspaceId, "/repo", <Component />)}
				</ActivityTabActivationContextProvider>
			</Provider>,
		);

		const split = screen.getByTestId("file-tab-split");
		expect(split.getAttribute("data-tree")).toBe("true");
		expect(split.getAttribute("data-preview")).toBe("true");
		const panel = screen.getByTestId("files-panel");
		expect(panel.getAttribute("data-cwd")).toBe("/repo");
		expect(panel.getAttribute("data-focus")).toBe(path);
		expect(panel.getAttribute("data-active")).toBe("true");
		expect(panel.getAttribute("data-reveal")).toBe("");
		expect(panel.getAttribute("data-consume-global")).toBe("false");
		expect(screen.getByTestId("file-preview").textContent).toContain("main.ts");

		// 在标签自己的树里点另一个文件：右侧预览跟着切换，不新开标签。
		act(() => {
			fireEvent.click(screen.getByRole("button", { name: "open-other" }));
		});
		expect(screen.getByTestId("file-preview").textContent).toContain("other.md");
		expect(store.get(filePreviewTabsByWorkspaceAtom).get(workspaceId)).toHaveLength(1);
		const panelAfter = screen.getByTestId("files-panel");
		expect(panelAfter.getAttribute("data-focus")).toBe("/repo/src/other.md");

		// 顶栏定位按钮针对当前预览的文件发局部请求，不把预览重置回标签初始文件。
		const revealIdBefore = panelAfter.getAttribute("data-reveal-id");
		act(() => {
			fireEvent.click(screen.getByRole("button", { name: "locate" }));
		});
		const panelLocated = screen.getByTestId("files-panel");
		expect(panelLocated.getAttribute("data-reveal")).toBe("/repo/src/other.md");
		expect(panelLocated.getAttribute("data-reveal-id")).not.toBe(revealIdBefore);
		expect(screen.getByTestId("file-preview").textContent).toContain("other.md");

		// 文件树右键菜单的「在标签页打开」才会新增标签并切过去。
		act(() => {
			fireEvent.click(screen.getByRole("button", { name: "menu-open-new-tab" }));
		});
		const tabs = store.get(filePreviewTabsByWorkspaceAtom).get(workspaceId) ?? [];
		expect(tabs.map((tab) => tab.path)).toEqual([path, "/repo/src/other.md"]);
		expect(store.get(activityPanelTabByProjectAtom).get(workspaceId)).toBe("file-preview:/repo/src/other.md");
		expect(filePreviewTabRevealNonce(store.get(filePreviewTabRevealNonceAtom), workspaceId, "/repo/src/other.md")).toBe(1);

		act(() => {
			fireEvent.click(screen.getByRole("button", { name: "close" }));
		});
		const afterClose = store.get(filePreviewTabsByWorkspaceAtom).get(workspaceId) ?? [];
		expect(afterClose.some((tab) => tab.path === path)).toBe(false);
	});

	it("updates the previewed file inside a file tab when that file is renamed from its tree", () => {
		const store = createStore();
		const workspaceId = "workspace-1";
		const path = "/repo/src/main.ts";
		store.set(filePreviewTabsByWorkspaceAtom, new Map([[workspaceId, [{ path, name: "main.ts" }]]]));
		store.set(activityPanelTabByProjectAtom, new Map([[workspaceId, `file-preview:${path}`]]));
		const Component = createFilePreviewTabDefinition(workspaceId, { path, name: "main.ts" }, 0).component;
		render(
			<Provider store={store}>
				<ActivityTabActivationContextProvider value>
					{withPanelContext(workspaceId, "/repo", <Component />)}
				</ActivityTabActivationContextProvider>
			</Provider>,
		);
		act(() => {
			fireEvent.click(screen.getByRole("button", { name: "open-other" }));
		});
		expect(screen.getByTestId("file-preview").textContent).toContain("other.md");

		act(() => {
			store.set(remapFilePreviewTabsPathAtom, { from: "/repo/src/other.md", to: "/repo/src/renamed.md" });
		});
		expect(screen.getByTestId("file-preview").textContent).toContain("renamed.md");
		expect(screen.getByTestId("files-panel").getAttribute("data-focus")).toBe("/repo/src/renamed.md");
	});

	it("reuses an existing preview tab and still sends a fresh locate request when opened in a new tab", () => {
		const store = createStore();
		const workspaceId = "workspace-1";
		const path = "/repo/src/main.ts";
		store.set(filePreviewTabsByWorkspaceAtom, new Map([[workspaceId, [{ path, name: "main.ts" }]]]));
		store.set(activityPanelTabByProjectAtom, new Map([[workspaceId, `file-preview:${path}`]]));
		const definition = createFilePreviewTabDefinition(workspaceId, { path, name: "main.ts" }, 0);
		const Component = definition.component;
		render(
			<Provider store={store}>
				<ActivityTabActivationContextProvider value>
					{withPanelContext(workspaceId, "/repo", <Component />)}
				</ActivityTabActivationContextProvider>
			</Provider>,
		);

		act(() => {
			fireEvent.click(screen.getByRole("button", { name: "open-other" }));
		});
		expect(screen.getByTestId("files-panel").getAttribute("data-focus")).toBe("/repo/src/other.md");

		// 同路径标签已存在时复用标签，但右键「在标签页打开」仍要重新定位到目标文件。
		act(() => {
			store.set(openFilePreviewTabAtom, { workspaceId, path, name: "main.ts" });
		});
		const panel = screen.getByTestId("files-panel");
		expect(store.get(filePreviewTabsByWorkspaceAtom).get(workspaceId)).toHaveLength(1);
		expect(screen.getByTestId("file-preview").textContent).toContain("main.ts");
		expect(panel.getAttribute("data-focus")).toBe(path);
		expect(panel.getAttribute("data-reveal")).toBe(path);
	});
});
