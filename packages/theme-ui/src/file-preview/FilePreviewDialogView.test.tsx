// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FilePreviewDialogView } from "./FilePreviewDialogView";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mounted: Array<{ root: Root; container: HTMLDivElement }> = [];

afterEach(() => {
	for (const { root, container } of mounted.splice(0)) {
		act(() => root.unmount());
		container.remove();
	}
});

function mount(onClose: () => void): HTMLDivElement {
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	mounted.push({ root, container });
	const item = { name: "v1.0.0_changelog.md", url: "blob:mock-url" };
	act(() =>
		root.render(
			<FilePreviewDialogView
				context={{ items: [item], index: 0 }}
				isImageGroup={false}
				item={item}
				labels={{ close: "关闭", download: "下载", showInFolder: "在文件夹中显示" }}
				lightbox={null}
				onClose={onClose}
				onDownload={() => {}}
				onGoNext={() => {}}
				onGoPrev={() => {}}
				onSelectIndex={() => {}}
				onShowInFolder={() => {}}
				previewBody={<div># 更新记录</div>}
			/>,
		),
	);
	return container;
}

describe("FilePreviewDialogView", () => {
	it("浮层在更新弹窗之上，且右上角关闭按钮可关闭浮层", () => {
		const onClose = vi.fn();
		const container = mount(onClose);
		const overlay = container.querySelector(".fixed.inset-0");
		expect(overlay?.className).toContain("z-[110]");
		const close = container.querySelector("button[title='关闭']") as HTMLButtonElement;
		expect(close).not.toBeNull();
		act(() => close.click());
		expect(onClose).toHaveBeenCalledTimes(1);
	});
});
