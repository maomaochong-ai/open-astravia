/**
 * frame 右键菜单的两种复制：点哪项就复制哪种；菜单开着时项目不增减——内容高度是异步
 * 量出来的，量完才撤掉一项的话，下面的「删除」会挪到指针底下。
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@astravia-org/plugin-sdk", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

import { FrameContextMenu } from "../src/canvas/FrameContextMenu";
import type { CopyRange } from "../src/materials/copy-frame-image";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
let copied: CopyRange[];

beforeEach(() => {
	copied = [];
	host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
});
afterEach(() => {
	act(() => root.unmount());
	host.remove();
});

const noop = (): void => {};
function render(canCopyFull: boolean): void {
	act(() =>
		root.render(
			<FrameContextMenu
				anchor={{ frameId: "index", x: 0, y: 0 }}
				canCopyFull={canCopyFull}
				onRename={noop}
				onCopyImage={(range) => copied.push(range)}
				onExportMockup={noop}
				onDelete={noop}
				onClose={noop}
			/>,
		),
	);
}
const item = (label: string): HTMLButtonElement | undefined =>
	[...host.querySelectorAll("button")].find((button) => button.textContent === label);

it("copies the first screen or the whole page depending on the item clicked", () => {
	render(true);
	act(() => item("canvas.frame.menu.copyImage")?.click());
	act(() => item("canvas.frame.menu.copyFullImage")?.click());
	expect(copied).toEqual(["viewport", "full"]);
});

it("offers a single copy item when nothing is hidden", () => {
	render(false);
	expect(item("canvas.frame.menu.copyImage")).toBeDefined();
	expect(item("canvas.frame.menu.copyFullImage")).toBeUndefined();
});

it("keeps its items in place when the measurement lands while open", () => {
	render(true);
	render(false);
	expect(item("canvas.frame.menu.copyFullImage")).toBeDefined();
});
