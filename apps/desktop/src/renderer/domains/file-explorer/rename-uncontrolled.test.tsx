// @vitest-environment jsdom

/**
 * 重命名输入框必须是「非受控」：挂载时给一次默认值，之后内容只由用户输入决定。
 *
 * 受控写法在真实 Chromium 里会移动光标——每敲一个字符都要经过「父层 setState → 重渲染 →
 * React 把 value 写回 DOM」，只要有一帧的 value 落后于 DOM（另一处状态先更新、渲染被排到
 * 下一帧，虚拟列表回收行、git 状态刷新都会造成这种错位），浏览器就把光标推到末尾：
 * 表现为在中间打字字符跳到结尾、退格也跳。
 *
 * 这条用例用一个「慢一拍」的父层把这个错位固定下来：受控实现会把输入内容覆盖回旧值，
 * 非受控实现不会碰 DOM。
 */

import type { FileExplorerEntry } from "@astravia-org/theme-ui/file-explorer";
import { FileTreeNodeView } from "@astravia-org/theme-ui/file-explorer";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

const ENTRY: FileExplorerEntry = {
	name: "alpha.ts",
	path: "/proj/alpha.ts",
	isDirectory: false,
	size: 1,
	modifiedAt: 0,
};

/** 父层的草稿永远比输入框慢一帧：这正是真实链路里「渲染被排到下一帧」的最坏情况。 */
function LaggingParent({ onSubmit }: { onSubmit: (path: string, name: string) => void }): JSX.Element {
	const [committed, setCommitted] = useState("alpha.ts");
	const [lagging, setLagging] = useState("alpha.ts");
	return (
		<FileTreeNodeView
			entry={ENTRY}
			depth={0}
			isExpanded={false}
			isLoading={false}
			isSelected={false}
			isRenaming
			renameValue={lagging}
			onRenameValueChange={(value) => {
				// 故意不立即回写：先记住新值，下一次渲染才交给子组件。
				setLagging(committed);
				setCommitted(value);
			}}
			onToggleDir={vi.fn()}
			onSelectEntry={vi.fn()}
			onContextMenu={vi.fn()}
			onRenameSubmit={onSubmit}
			onRenameCancel={vi.fn()}
			onFileMove={vi.fn()}
			onExternalDrop={vi.fn()}
			onNativeDragStart={vi.fn()}
		/>
	);
}

describe("重命名输入框不受父层重渲染影响", () => {
	it("父层把旧值回传时不覆盖已输入的内容，光标也不跳到末尾", async () => {
		const user = userEvent.setup();
		render(<LaggingParent onSubmit={vi.fn()} />);
		const input = screen.getByRole<HTMLInputElement>("textbox");

		await user.click(input);
		input.setSelectionRange(3, 3); // "alp|ha.ts"
		await user.keyboard("XY");

		expect(input.value).toBe("alpXYha.ts");
		expect(input.selectionStart).toBe(5);
	});
});
