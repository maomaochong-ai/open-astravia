// @vitest-environment jsdom
import type { StorageScan } from "@preload/api";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const translation = vi.hoisted(() => ({
	i18n: { language: "en" },
	t: (key: string) => key,
}));

vi.mock("react-i18next", () => ({ useTranslation: () => translation }));
vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => vi.fn(),
	useSearch: () => ({}),
}));
vi.mock("@domains/project/hooks/useProjects", () => ({
	useProjectActions: () => ({
		deleteSession: vi.fn(async () => undefined),
		removeProject: vi.fn(async () => undefined),
	}),
}));
vi.mock("@shared/components/ModelSelect", () => ({ useModelOptions: () => ({ options: [] }) }));

const { useStorageSettingsModel } = await import("./useStorageSettingsModel");

const SCAN: StorageScan = {
	scannedAt: 1,
	home: "/home/.astravia",
	totalBytes: 4096,
	groups: [{ id: "conversations", bytes: 4096 }],
	candidates: [],
	largest: [],
	explorer: {
		totalBytes: 4096,
		owners: [
			{
				path: "conversation/a",
				group: "conversations",
				bytes: 2048,
				lastActiveAt: Date.now() - 86_400_000 * 2,
				sessionPath: "/s/a.jsonl",
				children: [],
			},
			{
				path: "workspace/b",
				group: "projects",
				bytes: 2048,
				lastActiveAt: Date.now() - 86_400_000 * 40,
				children: [],
			},
		],
	},
};

describe("useStorageSettingsModel", () => {
	beforeEach(() => {
		(window as unknown as { astravia: unknown }).astravia = {
			storage: {
				scan: vi.fn(async () => SCAN),
				getLastScan: vi.fn(async () => null),
				clean: vi.fn(async () => ({ freedBytes: 0, trashedBytes: 0, items: [] })),
				trashOwner: vi.fn(async () => null),
			},
			session: { listSessions: vi.fn(async () => []) },
			conversationTags: { forgetConversations: vi.fn(async () => undefined) },
			shell: { showItemInFolder: vi.fn(async () => undefined) },
		};
	});

	it("memoizes explorer across unrelated tab and clean-selection updates", async () => {
		const { result } = renderHook(() => useStorageSettingsModel());
		await waitFor(() => expect(result.current.explorer).not.toBeNull());

		const initialExplorer = result.current.explorer;
		expect(initialExplorer?.owners).toHaveLength(2);

		act(() => result.current.onTabChange("content"));
		expect(result.current.explorer).toBe(initialExplorer);

		act(() => result.current.onToggleClean("downloads", false));
		expect(result.current.explorer).toBe(initialExplorer);
	});
});
