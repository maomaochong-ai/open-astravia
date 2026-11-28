// @vitest-environment jsdom

import { confirmDialogAtom } from "@shared/store/atoms";
import { act, renderHook } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { describe, expect, it, vi } from "vitest";
import { useAddProjectMenuModel } from "./useAddProjectMenuModel";

/**
 * 新建项目失败必须让用户看见。
 *
 * 创建会失败于目录已存在、名称竞态、权限或磁盘只读；而项目列表要等刷新后才出现新项目。
 * 失败被 void 吞掉时，用户看到的是「弹窗关闭、什么都没发生」——只能理解成「新建项目失败」。
 */

const createProject = vi.fn();

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("@domains/batch-tasks/hooks/useBatchTasks", () => ({ useBatchTasks: () => ({ refreshProjects: vi.fn() }) }));
vi.mock("../../../hooks/useProjects", () => ({
	useProjectActions: () => ({
		createProject,
		openProject: vi.fn(),
		openProjectPath: vi.fn(),
		refreshProjects: vi.fn(),
	}),
}));

describe("添加项目菜单", () => {
	it("新建失败时弹出错误说明，而不是无声关闭", async () => {
		createProject.mockRejectedValueOnce(new Error("目录已存在"));
		const store = createStore();
		const { result } = renderHook(() => useAddProjectMenuModel(), {
			wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
		});

		await act(async () => {
			result.current.confirmNewProject("demo");
		});

		expect(createProject).toHaveBeenCalledWith("demo");
		expect(store.get(confirmDialogAtom)).toMatchObject({
			title: "newProjectDialog.failedTitle",
			message: "目录已存在",
			variant: "danger",
		});
	});

	it("新建成功时不弹任何对话框", async () => {
		createProject.mockResolvedValueOnce("/work/demo");
		const store = createStore();
		const { result } = renderHook(() => useAddProjectMenuModel(), {
			wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
		});

		await act(async () => {
			result.current.confirmNewProject("demo");
		});

		expect(store.get(confirmDialogAtom)).toBeNull();
	});
});
