import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
	const handlers = new Map<string, (...args: unknown[]) => unknown>();
	return {
		handlers,
		ipcMain: {
			handle: vi.fn((channel: string, listener: (...args: unknown[]) => unknown) => {
				handlers.set(channel, listener);
			}),
			removeHandler: vi.fn((channel: string) => {
				handlers.delete(channel);
			}),
		},
		getStatus: vi.fn(),
		redetect: vi.fn(),
		reinstall: vi.fn(),
		installGit: vi.fn(),
		detectShellCandidatePathsAsync: vi.fn(),
		probeShellPaths: vi.fn(),
	};
});

vi.mock("electron", () => ({
	ipcMain: mocks.ipcMain,
}));

vi.mock("../runtimes/manager.js", () => ({
	getRuntimeManager: () => ({
		getStatus: mocks.getStatus,
		redetect: mocks.redetect,
		reinstall: mocks.reinstall,
		installGit: mocks.installGit,
	}),
}));

vi.mock("../runtimes/shell-candidates.js", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../runtimes/shell-candidates.js")>();
	return {
		...actual,
		detectShellCandidatePathsAsync: mocks.detectShellCandidatePathsAsync,
	};
});

vi.mock("@astravia/runtime-node/coding", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@astravia/runtime-node/coding")>();
	return {
		...actual,
		probeShellPaths: mocks.probeShellPaths,
	};
});

vi.mock("../agent-settings/settings-document-store.js", () => ({
	readAgentSettingsDocument: () => ({}),
	updateAgentSettingsDocument: vi.fn(),
}));

import { RUNTIMES_CHANNELS, registerRuntimesIpc } from "./runtimes.js";

describe("registerRuntimesIpc", () => {
	beforeEach(() => {
		mocks.handlers.clear();
		mocks.ipcMain.handle.mockClear();
		mocks.ipcMain.removeHandler.mockClear();
		mocks.getStatus.mockReset();
		mocks.redetect.mockReset();
		mocks.detectShellCandidatePathsAsync.mockReset();
	});

	it("awaits async getStatus, redetect, and listShellCandidates handlers", async () => {
		const fakeStatus = {
			node: { type: "node", ready: true, recommendedVersion: "22.22.2", activeSource: "managed", supported: true },
			python: {
				type: "python",
				ready: true,
				recommendedVersion: "3.13.12",
				activeSource: "managed",
				supported: true,
			},
			git: { available: true, source: "system", version: "2.48.0", install: { kind: "manual" } },
			mirrors: {
				npmRegistry: "https://registry.npmmirror.com",
				pipIndexUrl: "https://pypi.tuna.tsinghua.edu.cn/simple",
			},
		};
		const fakeShells = [
			{ path: "C:\\Program Files\\PowerShell\\7\\pwsh.exe", kind: "powershell", name: "PowerShell" },
		];

		mocks.getStatus.mockResolvedValue(fakeStatus);
		mocks.redetect.mockResolvedValue(fakeStatus);
		mocks.detectShellCandidatePathsAsync.mockResolvedValue(fakeShells);

		const cleanup = registerRuntimesIpc();
		try {
			const getStatusHandler = mocks.handlers.get(RUNTIMES_CHANNELS.GET_STATUS);
			const redetectHandler = mocks.handlers.get(RUNTIMES_CHANNELS.REDETECT);
			const listShellsHandler = mocks.handlers.get(RUNTIMES_CHANNELS.LIST_SHELL_CANDIDATES);

			expect(getStatusHandler).toBeDefined();
			expect(redetectHandler).toBeDefined();
			expect(listShellsHandler).toBeDefined();

			await expect(getStatusHandler?.()).resolves.toEqual(fakeStatus);
			await expect(redetectHandler?.()).resolves.toEqual(fakeStatus);
			await expect(listShellsHandler?.()).resolves.toEqual(fakeShells);
		} finally {
			cleanup();
		}
		expect(mocks.handlers.size).toBe(0);
	});
});
