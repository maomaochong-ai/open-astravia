// @vitest-environment jsdom
import type { DesktopApi } from "@preload/api";
import type { FilePreviewItem } from "@shared/store/atoms";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FilePreviewDialogView } from "./FilePreviewDialogView";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

const OUTSIDE = "/outside/photo.png";

function imageItem(path: string, name: string): FilePreviewItem {
	return { kind: "image", path, name };
}

function installHost({
	needs = false,
	grant = true,
	missing = false,
}: {
	needs?: boolean | ((path: string) => boolean);
	grant?: boolean;
	missing?: boolean;
} = {}) {
	const allowedRoots = new Set<string>();
	const isAllowed = (path: string): boolean =>
		[...allowedRoots].some((root) => path === root || path.startsWith(`${root}/`) || path.startsWith(`${root}\\`));
	const needsPreviewConsent = vi.fn(async (path: string) =>
		typeof needs === "function" ? needs(path) : needs && !isAllowed(path),
	);
	const requestPreviewConsent = vi.fn(async (path: string) => {
		if (grant) {
			const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
			allowedRoots.add(slash > 0 ? path.slice(0, slash) : path);
		}
		return grant;
	});
	const readFile = vi.fn(async (path: string) => {
		if (missing) throw new Error("ENOENT");
		return { content: btoa(path), encoding: "base64" };
	});
	const readTextPreviewFile = vi.fn(async () => ({ status: "text", content: "# notes" }));
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			fs: {
				needsPreviewConsent,
				requestPreviewConsent,
				readFile,
				readTextPreviewFile,
				watchDir: vi.fn(async () => undefined),
				unwatchDir: vi.fn(async () => undefined),
				onDirChanged: vi.fn(() => () => undefined),
			},
		},
	});
	return { needsPreviewConsent, requestPreviewConsent, readFile, readTextPreviewFile };
}

function renderDialog(item: FilePreviewItem, context: { items: FilePreviewItem[]; index: number } | null = null) {
	const previewContext = context ?? { items: [item], index: 0 };
	return render(
		<FilePreviewDialogView
			context={previewContext}
			isImageGroup={previewContext.items.length > 1}
			item={item}
			labels={{ close: "Close", download: "Download", showInFolder: "Show in folder" }}
			onClose={vi.fn()}
			onDownload={vi.fn()}
			onGoNext={vi.fn()}
			onGoPrev={vi.fn()}
			onSelectIndex={vi.fn()}
			onShowInFolder={vi.fn()}
		/>,
	);
}

afterEach(() => {
	cleanup();
	Reflect.deleteProperty(window, "astravia");
});

describe("PreviewConsentGate", () => {
	it("允许后显示图片与同组缩略图", async () => {
		const host = installHost({ needs: true });
		const items = [imageItem(OUTSIDE, "photo.png"), imageItem("/outside/other.png", "other.png")];
		renderDialog(items[0], { items, index: 0 });

		expect(await screen.findByText("previewConsent.title")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "previewConsent.allow" }));

		await waitFor(() => expect(screen.getByAltText("photo.png")).toBeTruthy());
		expect(host.requestPreviewConsent).toHaveBeenCalledWith(OUTSIDE);
		expect(await screen.findByAltText("other.png")).toBeTruthy();
	});

	it("允许后显示文档", async () => {
		installHost({ needs: true });
		const item: FilePreviewItem = { kind: "file", path: OUTSIDE.replace(".png", ".md"), name: "notes.md" };
		renderDialog(item);

		fireEvent.click(await screen.findByRole("button", { name: "previewConsent.allow" }));
		await waitFor(() => expect(screen.queryByText("previewConsent.title")).toBeNull());
	});

	it("拒绝后按钮可再点", async () => {
		const host = installHost({ needs: true, grant: false });
		renderDialog(imageItem(OUTSIDE, "photo.png"));

		fireEvent.click(await screen.findByRole("button", { name: "previewConsent.allow" }));
		await waitFor(() => expect(host.requestPreviewConsent).toHaveBeenCalledTimes(1));
		expect(screen.getByRole("button", { name: "previewConsent.allow" })).toBeTruthy();
	});

	it("询问过程出错时显示错误", async () => {
		const host = installHost({ needs: true });
		host.requestPreviewConsent.mockRejectedValue(new Error("dialog failed"));
		renderDialog(imageItem(OUTSIDE, "photo.png"));

		fireEvent.click(await screen.findByRole("button", { name: "previewConsent.allow" }));
		await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
		expect(screen.getByRole("alert").textContent).toBe("previewConsent.error");
	});

	it("范围内文件不询问", async () => {
		const host = installHost({ needs: (path) => path === OUTSIDE });
		renderDialog(imageItem("/inside/photo.png", "photo.png"));

		await waitFor(() => expect(screen.getByAltText("photo.png")).toBeTruthy());
		expect(host.requestPreviewConsent).not.toHaveBeenCalled();
		expect(screen.queryByText("previewConsent.title")).toBeNull();
	});
});
