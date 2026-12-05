import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ConfirmDialogView } from "./ConfirmDialogView";

const labels = { cancel: "取消", confirm: "确定" };

function renderDialog(state: Parameters<typeof ConfirmDialogView>[0]["state"]): string {
	return renderToStaticMarkup(
		<ConfirmDialogView
			labels={labels}
			onCancel={vi.fn()}
			onCheckboxCheckedChange={vi.fn()}
			onConfirm={vi.fn()}
			overlayRef={{ current: null }}
			state={state}
		/>,
	);
}

describe("ConfirmDialogView 可访问性", () => {
	it("把确认框暴露成带标题的模态对话框", () => {
		const html = renderDialog({ title: "删除这个工作空间？", message: "会话不会跟着删除。" });

		// 读屏需要知道这是一个模态、名称来自标题，而不是念出一串没有上下文的按钮。
		expect(html).toContain('role="dialog"');
		expect(html).toContain('aria-modal="true"');

		// 标题 id 由 useId 生成，断言两者指向同一个元素而不是写死某个值。
		const labelledBy = /aria-labelledby="([^"]+)"/.exec(html)?.[1];
		expect(labelledBy).toBeTruthy();
		expect(html).toContain(`<h3 id="${labelledBy}"`);
		expect(html).toContain("删除这个工作空间？");
	});

	it("没有状态时不渲染任何东西", () => {
		expect(renderDialog(null)).toBe("");
	});
});
