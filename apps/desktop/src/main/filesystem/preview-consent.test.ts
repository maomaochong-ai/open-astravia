import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, parse } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Windows 的临时目录就在用户主目录下，本来就可预览；把主目录指到别处才能稳定得到「范围外」的文件。
vi.mock("node:os", async (importOriginal) => ({
	...(await importOriginal<typeof import("node:os")>()),
	homedir: () => join(parse(process.cwd()).root, "astravia-test-home"),
}));
vi.mock("electron", () => ({
	protocol: {},
	app: {
		isPackaged: false,
		getAppPath: () => process.cwd(),
		getPath: () => process.cwd(),
	},
}));
// ipc/fs 在本 fork 额外引入主窗口/快捷面板模块；它们加载时读取 Electron app，本测试只验证协议与文件校验。
vi.mock("../window-manager.js", () => ({
	appIconPngPath: "",
	iconPath: {},
	trayIconPaths: {},
	getMainWindow: () => null,
}));

import { handleFileRequest } from "../file-protocol.js";
import { handleMediaRequest } from "../media-protocol.js";
import {
	deleteFilesystemPath,
	readFilesystemDirectory,
	readFilesystemFile,
	writeFilesystemFile,
} from "./filesystem-service.js";
import {
	consentScopeFor,
	needsPreviewConsent,
	type PreviewConsentScope,
	requestPreviewConsent,
} from "./preview-consent.js";

const mediaUrl = (path: string) => new Request(`astravia-media://local/stream?path=${encodeURIComponent(path)}`);
const fileUrl = (path: string) =>
	new Request(
		`astravia-file://local/${path.replaceAll("\\", "/").replace(/^\//, "").split("/").map(encodeURIComponent).join("/").replace("%3A", ":")}`,
	);

describe("previewing files outside every project", () => {
	let base = "";
	let folder = "";
	let image = "";

	beforeEach(async () => {
		base = await realpath(await mkdtemp(join(tmpdir(), "astravia-preview-consent-")));
		folder = join(base, "review");
		image = join(folder, "shot.png");
		await mkdir(folder);
		await writeFile(image, "image");
		await writeFile(join(folder, "notes.md"), "# notes");
		await writeFile(join(base, "sibling.txt"), "private");
	});

	afterEach(async () => {
		await rm(base, { recursive: true, force: true });
	});

	it("opens the file and its folder through every preview channel once the user agrees", async () => {
		expect(needsPreviewConsent(image)).toBe(true);
		await expect(readFilesystemFile(image)).rejects.toThrow("outside any previewable directory");
		expect((await handleMediaRequest(mediaUrl(image))).status).toBe(403);

		const asked: PreviewConsentScope[] = [];
		await expect(
			requestPreviewConsent(image, async (scope) => {
				asked.push(scope);
				return true;
			}),
		).resolves.toBe(true);

		expect(asked).toEqual([{ kind: "folder", path: folder }]);
		expect(needsPreviewConsent(image)).toBe(false);
		expect((await handleMediaRequest(mediaUrl(image))).status).toBe(200);
		expect((await handleFileRequest(fileUrl(image))).status).toBe(200);
		await expect(readFilesystemFile(join(folder, "notes.md"))).resolves.toEqual({
			content: "# notes",
			encoding: "utf8",
		});
	});

	it("grants nothing beyond viewing that folder", async () => {
		await requestPreviewConsent(image, async () => true);

		await expect(readFilesystemFile(join(base, "sibling.txt"))).rejects.toThrow("outside any previewable directory");
		await expect(writeFilesystemFile(image, "changed")).rejects.toThrow("outside any known project directory");
		await expect(deleteFilesystemPath(image)).rejects.toThrow("outside any known project directory");
		await expect(readFilesystemDirectory(folder)).rejects.toThrow("outside any known project directory");
	});

	it("does not follow a symlink from a consented folder to a file outside it", async () => {
		await requestPreviewConsent(image, async () => true);
		const link = join(folder, "escape.md");
		try {
			await symlink(join(base, "sibling.txt"), link);
		} catch (error) {
			// Windows 未开启开发者模式时创建符号链接会被拒绝；这不是行为断言失败。
			if ((error as NodeJS.ErrnoException).code === "EPERM") return;
			throw error;
		}
		await expect(readFilesystemFile(link)).rejects.toThrow("outside any previewable directory");
	});

	it("keeps the file closed when the user declines", async () => {
		await expect(requestPreviewConsent(image, async () => false)).resolves.toBe(false);
		await expect(readFilesystemFile(image)).rejects.toThrow("outside any previewable directory");
	});

	it("does not ask about a missing file or a folder", async () => {
		const confirm = vi.fn(async () => true);
		await expect(requestPreviewConsent(join(folder, "gone.png"), confirm)).rejects.toThrow("ENOENT");
		await expect(requestPreviewConsent(folder, confirm)).rejects.toThrow("Path is not a file");
		expect(needsPreviewConsent(image)).toBe(true);
	});

	it("leaves remote project files to their own access rules", () => {
		expect(needsPreviewConsent("ssh://build-01/etc/hosts")).toBe(false);
	});
});

describe("consentScopeFor", () => {
	it("covers only the file when it sits directly in a drive root, so one click never opens the whole drive", () => {
		const file = join(parse(process.cwd()).root, "clip.png");
		expect(consentScopeFor(file)).toEqual({ kind: "file", path: file });
	});
});
