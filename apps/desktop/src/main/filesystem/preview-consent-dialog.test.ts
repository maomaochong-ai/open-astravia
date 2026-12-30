import type { BrowserWindow } from "electron";
import { beforeEach, describe, expect, it, vi } from "vitest";

const electron = vi.hoisted(() => ({ showMessageBox: vi.fn() }));
vi.mock("electron", () => ({ dialog: { showMessageBox: electron.showMessageBox } }));
vi.mock("../i18n/index.js", () => ({
	mainT: (key: string, values?: { path?: string }) => (values?.path ? `${key} ${values.path}` : key),
}));

import { confirmPreviewConsent } from "./preview-consent-dialog.js";

const window = {} as BrowserWindow;

describe("confirmPreviewConsent", () => {
	beforeEach(() => {
		electron.showMessageBox.mockReset();
	});

	it.each([
		{ button: "Allow", response: 0, agreed: true },
		{ button: "Cancel or Escape", response: 1, agreed: false },
	])("treats $button as agreed=$agreed", async ({ response, agreed }) => {
		electron.showMessageBox.mockResolvedValue({ response, checkboxChecked: false });
		await expect(confirmPreviewConsent({ kind: "folder", path: "E:\\swarm" }, window)).resolves.toBe(agreed);
	});

	it("names exactly what will be opened, so a single file is not described as a folder", async () => {
		electron.showMessageBox.mockResolvedValue({ response: 1, checkboxChecked: false });
		await confirmPreviewConsent({ kind: "folder", path: "E:\\swarm" }, window);
		await confirmPreviewConsent({ kind: "file", path: "E:\\shot.png" }, window);

		expect(electron.showMessageBox.mock.calls.map(([, options]) => [options.message, options.detail])).toEqual([
			["previewConsent.folderMessage", "previewConsent.detail E:\\swarm"],
			["previewConsent.fileMessage", "previewConsent.detail E:\\shot.png"],
		]);
	});
});
