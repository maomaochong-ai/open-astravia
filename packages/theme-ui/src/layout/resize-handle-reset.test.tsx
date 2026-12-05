// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ResizeHandle } from "./ResizeHandle";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// 双击把手是「恢复默认尺寸」的常见约定；宿主据此把活动面板回到当前标签卡的默认宽度。
it("双击把手触发 onReset，不当作一次拖动", () => {
	const host = document.createElement("div");
	document.body.append(host);
	const root = createRoot(host);
	const onReset = vi.fn();
	const onResize = vi.fn();
	act(() => root.render(createElement(ResizeHandle, { side: "left", onResize, onReset })));

	const handle = host.querySelector<HTMLElement>("[data-resize-handle]");
	act(() => {
		handle?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
	});

	expect(onReset).toHaveBeenCalledOnce();
	expect(onResize).not.toHaveBeenCalled();
	act(() => root.unmount());
	host.remove();
});
