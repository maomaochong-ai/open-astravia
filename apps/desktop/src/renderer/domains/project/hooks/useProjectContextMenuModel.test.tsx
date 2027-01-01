// @vitest-environment jsdom
import { toastsAtom } from "@shared/store/atoms";
import { act, cleanup, renderHook } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useProjectContextMenuModel } from "./useProjectContextMenuModel";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const store = getDefaultStore();
const writeText = vi.fn(async (_text: string) => undefined);

beforeEach(() => {
	writeText.mockClear();
	store.set(toastsAtom, []);
	Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: { shell: { showInFolder: vi.fn(async () => undefined) } },
	});
});

afterEach(cleanup);

describe("useProjectContextMenuModel", () => {
	it("copies the project filesystem path and reports success", async () => {
		const onClose = vi.fn();
		const { result } = renderHook(() =>
			useProjectContextMenuModel({
				project: { cwd: "D:/work/widgets", name: "Widgets", sessionCount: 1, type: "normal" },
				onArchive: vi.fn(),
				onClose,
				onRemove: vi.fn(),
			}),
		);

		expect(result.current.labels.copyProjectPath).toBe("contextMenu.copyProjectPath");
		expect(result.current.onCopyPath).toBeTypeOf("function");
		act(() => result.current.onCopyPath?.());
		expect(onClose).toHaveBeenCalledOnce();
		expect(writeText).toHaveBeenCalledWith("D:/work/widgets");
		await Promise.resolve();
		expect(store.get(toastsAtom).at(-1)).toMatchObject({
			variant: "success",
			message: "contextMenu.projectPathCopied",
		});
	});

	it("reports a clipboard failure without throwing", async () => {
		writeText.mockRejectedValueOnce(new Error("denied"));
		const { result } = renderHook(() =>
			useProjectContextMenuModel({
				project: { cwd: "D:/work/widgets", name: "Widgets", sessionCount: 1, type: "normal" },
				onArchive: vi.fn(),
				onClose: vi.fn(),
				onRemove: vi.fn(),
			}),
		);
		act(() => result.current.onCopyPath?.());
		await Promise.resolve();
		expect(store.get(toastsAtom).at(-1)).toMatchObject({
			variant: "error",
			message: "contextMenu.copyProjectPathFailed",
		});
	});
});
