/**
 * @vitest-environment jsdom
 */
import { act, renderHook } from "@testing-library/react";
import { useAtom, useSetAtom } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { filePreviewAtom } from "../store/file-preview-atoms";
import { updaterStateAtom } from "../store/updater-atoms";
import { useUpdateCheckerModel } from "./useUpdateCheckerModel";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({
		t: (key: string, params?: Record<string, unknown>) =>
			key === "updaterExternallyManaged" && params ? `${key}:${params.version}` : key,
		i18n: { exists: () => true },
	}),
}));

describe("useUpdateCheckerModel", () => {
	beforeEach(() => {
		if (typeof URL.createObjectURL !== "function") {
			URL.createObjectURL = vi.fn((_blob: Blob) => "blob:mock-url");
		}
	});
	it("sets global markdown preview when onViewMore is called", () => {
		let globalPreview: any = null;

		const { result } = renderHook(() => {
			const setUpdaterState = useSetAtom(updaterStateAtom);
			const [preview] = useAtom(filePreviewAtom);
			globalPreview = preview;
			const model = useUpdateCheckerModel();
			return { setUpdaterState, model };
		});

		act(() => {
			result.current.setUpdaterState({
				phase: "available",
				currentVersion: "1.0.0",
				latestVersion: "1.1.0",
				releaseNote: "# Release 1.1.0\n- Great feature\n- Bug fix",
			});
		});

		expect(result.current.model.phase).toBe("available");
		expect(result.current.model.releaseNote).toContain("Great feature");

		act(() => {
			result.current.model.onViewMore?.();
		});

		expect(globalPreview).not.toBeNull();
		expect(globalPreview.name).toBe("v1.1.0_changelog.md");
		expect(globalPreview.url).toMatch(/^blob:/);
		expect(globalPreview.mime).toBe("text/markdown");
	});

	it("external update management explains the channel and hides checking", () => {
		const { result } = renderHook(() => {
			const setUpdaterState = useSetAtom(updaterStateAtom);
			const model = useUpdateCheckerModel();
			return { setUpdaterState, model };
		});

		act(() => {
			result.current.setUpdaterState({
				phase: "idle",
				currentVersion: "1.0.0",
				externallyManaged: true,
			});
		});

		expect(result.current.model.statusText).toBe("updaterExternallyManaged:1.0.0");
		expect(result.current.model.onCheck).toBeUndefined();
		expect(result.current.model.onRestart).toBeUndefined();
	});

	it("ready phase restarts immediately through updater.install", () => {
		const install = vi.fn(async () => undefined);
		(window as unknown as { astravia: unknown }).astravia = { updater: { install } };
		const { result } = renderHook(() => {
			const setUpdaterState = useSetAtom(updaterStateAtom);
			const model = useUpdateCheckerModel();
			return { setUpdaterState, model };
		});

		act(() => {
			result.current.setUpdaterState({
				phase: "ready",
				currentVersion: "1.0.0",
				latestVersion: "1.1.0",
			});
		});

		expect(result.current.model.phase).toBe("ready");
		expect(result.current.model.onRestart).toBeTypeOf("function");
		act(() => {
			result.current.model.onRestart?.();
		});
		expect(install).toHaveBeenCalledTimes(1);
	});

	it("hides the restart action for externally managed installs even when ready", () => {
		const { result } = renderHook(() => {
			const setUpdaterState = useSetAtom(updaterStateAtom);
			const model = useUpdateCheckerModel();
			return { setUpdaterState, model };
		});

		act(() => {
			result.current.setUpdaterState({
				phase: "ready",
				currentVersion: "1.0.0",
				latestVersion: "1.1.0",
				externallyManaged: true,
			});
		});

		expect(result.current.model.onRestart).toBeUndefined();
		expect(result.current.model.onCheck).toBeUndefined();
	});
});
