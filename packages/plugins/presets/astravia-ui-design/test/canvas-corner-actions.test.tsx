/**
 * 画布右上角按钮组的构成：只有三格——版本历史 | 导出 | 第三格（本仓是「运行」）。
 *
 * 备注显隐开关归底部工具栏（和备注工具拼成一颗胶囊），刷新按钮按参照实现取消：
 * 恢复路径是文件监听 / HMR 与引擎恢复横幅，不再占一个常驻控件。
 * 顺序是产品要求，不是实现细节，所以按 DOM 顺序断言。
 */
import { expect, it, vi } from "vitest";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

import { act } from "react";
import { createRoot } from "react-dom/client";
import { CanvasCornerActions } from "../src/canvas/CanvasCornerActions";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface Rendered {
	host: HTMLElement;
	buttons: HTMLButtonElement[];
	calls: string[];
	cleanup(): void;
}

function render(options: { runDisabled?: boolean; density?: "full" | "compact" | "tight" } = {}): Rendered {
	const host = document.createElement("div");
	document.body.appendChild(host);
	const root = createRoot(host);
	const calls: string[] = [];
	act(() => {
		root.render(
			<CanvasCornerActions
				offsetTop={0}
				historyOpen={false}
				density={options.density ?? "full"}
				onExport={() => calls.push("export")}
				materials={{ selectedCount: 0, totalCount: 1, progress: null, onPick: (action) => calls.push(action) }}
				onToggleHistory={() => calls.push("history")}
				trailing={
					<button
						type="button"
						disabled={options.runDisabled ?? false}
						title="canvas.run"
						onClick={() => calls.push("run")}
					>
						canvas.run
					</button>
				}
			/>,
		);
	});
	return {
		host,
		buttons: [...host.querySelectorAll("button")],
		calls,
		cleanup: () => {
			act(() => root.unmount());
			host.remove();
		},
	};
}

it("只有三格：版本历史 | 导出 | 第三格（运行），备注开关不在这里", () => {
	const { host, buttons, calls, cleanup } = render();
	expect(buttons.map((button) => button.getAttribute("aria-label") ?? button.getAttribute("title"))).toEqual([
		"controlbar.history",
		"canvas.export.label",
		"canvas.run",
	]);
	// 备注开关已搬到底部工具栏：这里既没有 switch，也不再有刷新按钮。
	expect(host.querySelector('[role="switch"]')).toBeNull();
	expect(host.querySelector('[title="canvas.refresh"]')).toBeNull();
	// 打开面板的动作带文字：纯 icon 认不出「版本历史」和「导出」的区别。
	expect(buttons[0]?.textContent).toContain("controlbar.history");
	expect(buttons[1]?.textContent).toContain("canvas.export.label");

	act(() => buttons[0]?.click());
	act(() => buttons[2]?.click());
	expect(calls).toEqual(["history", "run"]);
	cleanup();
});

it("disables the third slot when the design has no frames", () => {
	const { buttons, calls, cleanup } = render({ runDisabled: true });
	const run = buttons[2];
	expect(run?.disabled).toBe(true);
	act(() => run?.click());
	expect(calls).toEqual([]);
	cleanup();
});

it("收起按钮文字只留图标：窄档下不再挤成两行", () => {
	const { buttons, cleanup } = render({ density: "compact" });
	expect(buttons[0]?.textContent).not.toContain("controlbar.history");
	expect(buttons[0]?.getAttribute("aria-label")).toBe("controlbar.history");
	cleanup();
});
