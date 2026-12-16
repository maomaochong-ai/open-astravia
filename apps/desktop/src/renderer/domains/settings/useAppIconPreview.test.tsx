// @vitest-environment jsdom

import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { APP_ICON_DEFAULT, type AppIconId } from "@/shared/app-icon";

describe("useAppIconPreview", () => {
	beforeEach(() => {
		vi.resetModules();
	});

	it("returns the default icon preview synchronously without loading the full preview map", async () => {
		const { getCachedAppIconPreview, useAppIconPreview } = await import("./useAppIconPreview");
		const defaultPreview = getCachedAppIconPreview(APP_ICON_DEFAULT);

		const { result } = renderHook(() => useAppIconPreview(APP_ICON_DEFAULT));
		expect(result.current).toBe(defaultPreview);
		expect(result.current).toContain("monogram-m.png");
	});

	it("lazily resolves non-default icon previews and reuses the cached map on subsequent switches", async () => {
		const { useAppIconPreview } = await import("./useAppIconPreview");

		const { result, rerender } = renderHook(({ iconId }: { iconId: AppIconId }) => useAppIconPreview(iconId), {
			initialProps: { iconId: "monogram-a" as AppIconId },
		});

		await waitFor(() => expect(result.current).toContain("monogram-a.png"));

		rerender({ iconId: "architect" });
		expect(result.current).toContain("architect.png");

		rerender({ iconId: APP_ICON_DEFAULT });
		expect(result.current).toContain("monogram-m.png");
	});
});
