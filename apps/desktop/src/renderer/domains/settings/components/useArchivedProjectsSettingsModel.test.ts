// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const translation = vi.hoisted(() => ({
	i18n: { language: "zh" },
	t: (key: string) => key,
}));

vi.mock("react-i18next", () => ({ useTranslation: () => translation }));
vi.mock("@domains/project/hooks/useProjects", () => ({
	useProjectActions: () => ({
		unarchiveProject: vi.fn(async () => undefined),
		deleteArchivedProject: vi.fn(async () => undefined),
		refreshProjects: vi.fn(async () => undefined),
	}),
}));

const { useArchivedProjectsSettingsModel } = await import("./useArchivedProjectsSettingsModel");

let projectsChangedHandler: (() => void) | undefined;
const configGet = vi.fn();

beforeEach(() => {
	projectsChangedHandler = undefined;
	configGet.mockReset();
	(window as unknown as { astravia: unknown }).astravia = {
		config: {
			get: configGet,
			onProjectsChanged: (handler: () => void) => {
				projectsChangedHandler = handler;
				return () => {
					projectsChangedHandler = undefined;
				};
			},
		},
	};
});

describe("useArchivedProjectsSettingsModel", () => {
	it("挂载时读取归档项目，项目变更广播触发后重新读取", async () => {
		configGet.mockResolvedValueOnce({ archivedProjects: [] });
		const { result } = renderHook(() => useArchivedProjectsSettingsModel());

		await waitFor(() => expect(result.current.projects).toEqual([]));

		// 侧栏归档项目会触发主进程的项目变更广播；列表应跟着刷新。
		configGet.mockResolvedValueOnce({ archivedProjects: [{ path: "/p/a", name: "a" }] });
		await act(async () => {
			projectsChangedHandler?.();
		});

		await waitFor(() => expect(result.current.projects).toEqual([{ path: "/p/a", name: "a" }]));
	});
});
