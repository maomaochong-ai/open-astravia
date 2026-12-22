// @vitest-environment jsdom
import { TooltipProvider } from "@astravia-org/ui";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DefaultSessionRowView } from "./DefaultSessionRowView";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root | undefined;
let container: HTMLDivElement | undefined;

afterEach(() => {
	if (root) act(() => root?.unmount());
	container?.remove();
	root = undefined;
	container = undefined;
});

function renderRow(overrides: Partial<React.ComponentProps<typeof DefaultSessionRowView>> = {}) {
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	act(() => {
		root?.render(
			<TooltipProvider>
				<DefaultSessionRowView
				label="重构登录流程"
				contextMenuEnabled
				active={false}
				running={false}
				renaming={false}
				scheduled={false}
				onOpenContextMenu={vi.fn()}
				onRename={vi.fn()}
				onRenameDone={vi.fn()}
				onSelect={vi.fn()}
					{...overrides}
				/>
			</TooltipProvider>,
		);
	});
	return container;
}

/**
 * 会话行的文字起点必须与项目行一致：没有瞬时状态、没有标签色点时不画行首图标。
 * 早先这里有一个「默认对话气泡」兜底图标，导致每行文字比项目名后移一格。
 */
describe("默认对话区会话行的行首占位", () => {
	it("没有状态与标签时不渲染行首图标", () => {
		const el = renderRow();
		expect(el.querySelector("[data-session-leading-icon]")).toBeNull();
	});

	it("运行中才出现旋转图标", () => {
		const el = renderRow({ running: true });
		const icon = el.querySelector("[data-session-leading-icon]");
		expect(icon).not.toBeNull();
		// 窗口失焦时运行中图标也不该被暂停成静止状态。
		expect(icon?.getAttribute("data-animate-when-inactive")).toBe("");
	});

	it("等你处理时用问号状态图标，而不是标签色点", () => {
		const el = renderRow({ waiting: true, tagColors: ["#f00"] });
		const icon = el.querySelector("[data-session-leading-icon]");
		expect(icon?.getAttribute("data-session-waiting")).toBe("true");
		expect(el.querySelectorAll("[data-session-leading-icon]")).toHaveLength(1);
	});
});
