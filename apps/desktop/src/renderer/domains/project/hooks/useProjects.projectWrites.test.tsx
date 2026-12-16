// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { INITIAL_SPACES, MAIN_SPACE, spaceOf, spacesAtom } from "@shared/store/spaces";
import { selectWorkspaceAtom } from "@shared/workspace/workspace-atoms";
import { useProjectActions } from "./useProjects";

const PROJECTS_CACHE_STORAGE_KEY = "astravia-projects-cache-v1";

/**
 * 项目列表只有一条写路径：主进程的 ProjectService。
 *
 * 渲染进程以前是自己 `config.get()` → 改数组 → `config.set()`，与插件/Action 走的服务
 * 并行。那条路绕开了「必须是绝对路径」「必须是目录」的校验，也不发变更广播，于是同一
 * 个项目从侧边栏加和从插件加会得到不同结果，别的窗口还看不见。这里锁住重构后的不变量：
 * 侧边栏的增删改归档一律经过 `window.astravia.project.*`，且一次都不碰 `config.set`。
 */

const configSet = vi.fn(async () => {});
const project = {
	readMeta: vi.fn(async () => null),
	create: vi.fn(async ({ name }: { name: string }) => ({ path: `/workspace/${name}`, name })),
	open: vi.fn(async () => ({ path: "/picked/repo", name: "repo" })),
	list: vi.fn(
		async (): Promise<{
			workspacePath: string;
			projects: { path: string; name: string }[];
			archivedProjects: { path: string; name: string }[];
		}> => ({ workspacePath: "/workspace", projects: [], archivedProjects: [] }),
	),
	archive: vi.fn(async () => {}),
	unarchive: vi.fn(async () => {}),
	remove: vi.fn(async () => {}),
};
const selectFolder = vi.fn(async () => "/picked/repo");

vi.stubGlobal(
	"window",
	Object.assign(globalThis.window, {
		astravia: {
			config: {
				get: async () => ({ projects: [], archivedProjects: [], defaultConversationCwd: "" }),
				set: configSet,
				onProjectsChanged: () => () => {},
			},
			project,
			dialog: { selectFolder },
			session: {
				listSessions: async () => [],
				onSessionsChanged: () => () => {},
			},
			im: { onSessionChanged: () => () => {} },
		},
	}),
);

describe("侧边栏的项目写入", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		localStorage.removeItem(PROJECTS_CACHE_STORAGE_KEY);
	});

	afterEach(() => {
		localStorage.removeItem(PROJECTS_CACHE_STORAGE_KEY);
	});

	it("新建、打开、归档、取消归档、移除都走 ProjectService，且从不直写配置", async () => {
		const { result } = renderHook(() => useProjectActions());

		await act(async () => {
			await expect(result.current.createProject("demo")).resolves.toBe("/workspace/demo");
		});
		expect(project.create).toHaveBeenCalledWith({ name: "demo" });

		await act(async () => {
			await expect(result.current.openProject()).resolves.toBe("/picked/repo");
		});
		expect(selectFolder).toHaveBeenCalledOnce();
		// 打开前先取一次列表快照：只有这样才能分清「刚登记的」与「早就在的」项目。
		expect(project.list).toHaveBeenCalledOnce();
		expect(project.open).toHaveBeenCalledWith({ path: "/picked/repo" });

		await act(async () => {
			await result.current.archiveProject("/picked/repo");
			await result.current.unarchiveProject("/picked/repo");
			await result.current.removeProject("/picked/repo");
		});
		expect(project.archive).toHaveBeenCalledWith("/picked/repo");
		expect(project.unarchive).toHaveBeenCalledWith("/picked/repo");
		expect(project.remove).toHaveBeenCalledWith("/picked/repo");

		await waitFor(() => expect(configSet).not.toHaveBeenCalled());
	});

	it("取消选择目录时不登记任何项目", async () => {
		selectFolder.mockResolvedValueOnce("");
		const { result } = renderHook(() => useProjectActions());

		await act(async () => {
			await expect(result.current.openProject()).resolves.toBeNull();
		});

		expect(project.open).not.toHaveBeenCalled();
		expect(configSet).not.toHaveBeenCalled();
	});

	it("再次打开已登记的项目只切过去，不把它搬进当前空间", async () => {
		const store = getDefaultStore();
		const spaceId = "space-a";
		store.set(spacesAtom, {
			...INITIAL_SPACES,
			spaces: [{ id: spaceId, name: "A", icon: { kind: "solar", value: "folder" } }],
			selected: spaceId,
		});
		const { result } = renderHook(() => useProjectActions());

		// 新项目落在当前空间，否则刚打开就在分组里找不到。
		project.list.mockResolvedValueOnce({ workspacePath: "/ws", projects: [], archivedProjects: [] });
		project.open.mockResolvedValueOnce({ path: "/picked/new", name: "new" });
		await act(async () => {
			await result.current.openProjectPath("/picked/new");
		});
		expect(spaceOf(store.get(spacesAtom), { kind: "project", key: "/picked/new" })).toBe(spaceId);

		// 已在别的空间里的项目，再次打开只是去用它：归属不能变，界面跟它走。
		store.set(selectWorkspaceAtom, MAIN_SPACE);
		project.list.mockResolvedValueOnce({
			workspacePath: "/ws",
			projects: [{ path: "/picked/new", name: "new" }],
			archivedProjects: [],
		});
		project.open.mockResolvedValueOnce({ path: "/picked/new", name: "new" });
		await act(async () => {
			await result.current.openProjectPath("/picked/new");
		});
		expect(spaceOf(store.get(spacesAtom), { kind: "project", key: "/picked/new" })).toBe(spaceId);
		expect(store.get(spacesAtom).selected).toBe(spaceId);
	});
});
