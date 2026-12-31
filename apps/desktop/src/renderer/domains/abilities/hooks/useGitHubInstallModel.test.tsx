// @vitest-environment jsdom
import type { GitHubInspection } from "@preload/api";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useGitHubInstallModel } from "./useGitHubInstallModel";

const inspectGitHub = vi.fn();
const disposeGitHubInspection = vi.fn(async () => undefined);

const inspection: GitHubInspection = {
	id: "inspection-1",
	repository: "acme/tools",
	url: "https://github.com/acme/tools",
	plugins: [],
	skills: [],
	marketplace: false,
	releasesSkipped: false,
};

beforeEach(() => {
	inspectGitHub.mockReset();
	disposeGitHubInspection.mockReset();
	vi.stubGlobal("astravia", {
		abilities: {
			inspectGitHub,
			disposeGitHubInspection,
			installFromGitHub: vi.fn(),
			onGitHubInspectionProgress: vi.fn(() => () => undefined),
		},
	});
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("useGitHubInstallModel address changes", () => {
	it("keeps idle and ignores the old inspection result when the address changes mid-inspection", async () => {
		let resolveInspection: ((value: GitHubInspection) => void) | undefined;
		inspectGitHub.mockReturnValue(
			new Promise<GitHubInspection>((resolve) => {
				resolveInspection = resolve;
			}),
		);
		const { result } = renderHook(() =>
			useGitHubInstallModel({
				onInstalled: () => undefined,
				onDone: () => undefined,
			}),
		);

		act(() => result.current.setAddress("acme/tools"));
		act(() => result.current.inspect());
		expect(result.current.address).toBe("acme/tools");
		expect(result.current.phase).toBe("inspecting");
		const oldId = (inspectGitHub.mock.calls[0] as [string, string])[0];
		expect(oldId).toBeTruthy();

		act(() => result.current.setAddress("acme/other"));

		expect(result.current.phase).toBe("idle");
		expect(result.current.inspection).toBeNull();

		await act(async () => {
			resolveInspection?.(inspection);
			await Promise.resolve();
			await Promise.resolve();
		});

		expect(result.current.address).toBe("acme/other");
		expect(result.current.phase).toBe("idle");
		expect(result.current.inspection).toBeNull();
		expect(disposeGitHubInspection).toHaveBeenCalledWith(oldId);
	});
});
