// @vitest-environment jsdom

import { act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UpdateRestartDialogView } from "./UpdateRestartDialogView";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const URL_ZH = "https://github.com/openastravia/open-astravia/releases/download/v0.6.34/whats-new-zh.webp";
const mounted: Array<{ root: Root; container: HTMLDivElement }> = [];

afterEach(() => {
	for (const { root, container } of mounted.splice(0)) {
		act(() => root.unmount());
		container.remove();
	}
});

function mount(onOpenImage?: (image: { src: string; alt: string }) => void): {
	container: HTMLDivElement;
	viewAll: ReturnType<typeof vi.fn>;
} {
	const viewAll = vi.fn();
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	mounted.push({ root, container });
	act(() =>
		root.render(
			<UpdateRestartDialogView
				bannerSrc={undefined}
				closeLabel="关闭"
				earlierReleaseNotes={[
					{
						id: "0.6.23",
						note: `### 新增\n\n- 功能 B\n\n![旧版配图](${URL_ZH})`,
						title: "Astravia 0.6.23",
					},
				]}
				earlierTitle="更早的版本"
				onClose={() => {}}
				onOpenImage={onOpenImage}
				overlayRef={createRef<HTMLDivElement>()}
				releaseNote="### 新增\n\n- 功能 C"
				title="发现新版本"
				viewAll={{ label: "查看全部更新记录", onClick: viewAll }}
				visible
			/>,
		),
	);
	return { container, viewAll };
}

function findButton(container: HTMLElement, text: string): HTMLButtonElement {
	const button = Array.from(container.querySelectorAll("button")).find((candidate) =>
		candidate.textContent?.includes(text),
	);
	if (!button) throw new Error(`button not found: ${text}`);
	return button as HTMLButtonElement;
}

describe("UpdateRestartDialogView interaction", () => {
	it("点击更早的版本展开完整发布记录，并可在其配图上打开灯箱", () => {
		const onOpenImage = vi.fn();
		const { container } = mount(onOpenImage);
		const toggle = findButton(container, "Astravia 0.6.23");
		expect(toggle.getAttribute("aria-expanded")).toBe("false");
		expect(container.textContent).not.toContain("功能 B");

		act(() => toggle.click());
		expect(toggle.getAttribute("aria-expanded")).toBe("true");
		expect(container.textContent).toContain("功能 B");

		const image = container.querySelector("img[data-release-image]") as HTMLImageElement;
		expect(image).not.toBeNull();
		act(() => {
			image.dispatchEvent(new Event("load"));
		});
		const imageButton = container.querySelector("button[aria-label='旧版配图']") as HTMLButtonElement;
		expect(imageButton).not.toBeNull();
		act(() => imageButton.click());
		expect(onOpenImage).toHaveBeenCalledWith({ src: URL_ZH, alt: "旧版配图" });
	});

	it("底部外链按钮触发完整更新记录入口", () => {
		const { container, viewAll } = mount();
		const link = findButton(container, "查看全部更新记录");
		act(() => link.click());
		expect(viewAll).toHaveBeenCalledTimes(1);
	});
});
