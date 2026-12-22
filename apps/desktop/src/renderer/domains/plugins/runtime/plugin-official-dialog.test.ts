import { afterEach, describe, expect, it, vi } from "vitest";
import { createOfficialDialogApi } from "./plugin-official-dialog";

describe("createOfficialDialogApi", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("delegates selectFolder to the host dialog after the official check", async () => {
		const selectFolder = vi.fn(async () => "D:/projects/demo");
		vi.stubGlobal("window", {
			astravia: {
				dialog: {
					selectFolder,
					saveCopy: vi.fn(),
					openFileContents: vi.fn(async () => []),
				},
			},
		});
		const assertOfficial = vi.fn();
		const api = createOfficialDialogApi(assertOfficial);
		await expect(api.selectFolder()).resolves.toBe("D:/projects/demo");
		expect(assertOfficial).toHaveBeenCalledOnce();
		expect(selectFolder).toHaveBeenCalledOnce();
	});
});
