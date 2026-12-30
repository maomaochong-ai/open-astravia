// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

/**
 * radix 的浮层原语在 jsdom 下依赖大量布局 API，仓库既有做法是把 `@astravia-org/ui` 换成
 * 结构等价的轻量实现（见 content-creation/test/canvas-project-menu.dom.test.tsx），
 * 这里沿用同一策略：菜单树的渲染与回调路由是被测对象，定位行为交给 radix。
 * 菜单组件按子路径导入，mock 目标必须与导入路径一致才会生效。
 */
vi.mock("@astravia-org/ui/utils", () => ({
	cn: (...classes: unknown[]) => classes.filter(Boolean).join(" "),
}));

vi.mock("@astravia-org/ui/dropdown-menu", () => ({
	DropdownMenu: ({ children }: { children: ReactNode }) => <div>{children}</div>,
	DropdownMenuTrigger: () => null,
	DropdownMenuContent: ({ children }: { children: ReactNode }) => <div role="menu">{children}</div>,
	DropdownMenuItem: ({ children, onSelect, disabled, ...props }: MockMenuItemProps) => (
		<button type="button" role="menuitem" disabled={disabled} onClick={() => onSelect?.({} as Event)} {...props}>
			{children}
		</button>
	),
	DropdownMenuSeparator: () => <hr />,
	DropdownMenuSub: ({ children }: { children: ReactNode }) => <div>{children}</div>,
	DropdownMenuSubTrigger: ({ children }: { children: ReactNode }) => (
		<button type="button" role="menuitem">
			{children}
		</button>
	),
	DropdownMenuSubContent: ({ children }: { children: ReactNode }) => <div role="menu">{children}</div>,
}));

const { SessionContextMenuView } = await import("@astravia-org/theme-ui/project");

interface MockMenuItemProps extends Omit<ComponentProps<"button">, "onSelect"> {
	onSelect?: (event: Event) => void;
}

describe("SessionContextMenuView", () => {
	it("keeps pin and folder actions for read-only sessions while hiding mutations", () => {
		const onTogglePin = vi.fn();
		const onOpenInFolder = vi.fn();
		render(
			<SessionContextMenuView
				canDelete={false}
				canRename={false}
				labels={{ pin: "Pin", rename: "Rename", openInFolder: "Open folder", delete: "Delete" }}
				onClose={vi.fn()}
				onDelete={vi.fn()}
				onOpenInFolder={onOpenInFolder}
				onRename={vi.fn()}
				onTogglePin={onTogglePin}
				x={10}
				y={10}
			/>,
		);

		expect(screen.queryByRole("menuitem", { name: "Rename" })).toBeNull();
		expect(screen.queryByRole("menuitem", { name: "Delete" })).toBeNull();
		fireEvent.click(screen.getByRole("menuitem", { name: "Pin" }));
		fireEvent.click(screen.getByRole("menuitem", { name: "Open folder" }));
		expect(onTogglePin).toHaveBeenCalledOnce();
		expect(onOpenInFolder).toHaveBeenCalledOnce();
	});

	it("renders the tag submenu contents when extra items are supplied", () => {
		const onAssign = vi.fn();
		render(
			<SessionContextMenuView
				canDelete
				canRename
				extraItems={[
					{
						kind: "submenu",
						id: "tags",
						label: "Tags",
						items: [
							{ kind: "item", id: "tag-new", label: "New tag", onSelect: vi.fn() },
							{ kind: "separator", id: "sep" },
							{ kind: "item", id: "tag-1", label: "Urgent", dotColor: "#ff5f57", checked: true, onSelect: onAssign },
						],
					},
				]}
				labels={{ pin: "Pin", rename: "Rename", openInFolder: "Open folder", delete: "Delete" }}
				onClose={vi.fn()}
				onDelete={vi.fn()}
				onOpenInFolder={vi.fn()}
				onRename={vi.fn()}
				onTogglePin={vi.fn()}
				x={10}
				y={10}
			/>,
		);

		expect(screen.getByRole("menuitem", { name: "Tags" })).toBeTruthy();
		fireEvent.click(screen.getByRole("menuitem", { name: "Urgent" }));
		expect(onAssign).toHaveBeenCalledOnce();
	});

	// Team 会话现在也能重命名/删除（origin/dev af9c542e），断言等价于原来的 Team 用例。
	it("renders mutating actions when the session allows them", () => {
		const onRename = vi.fn();
		const onDelete = vi.fn();
		render(
			<SessionContextMenuView
				canDelete
				canRename
				labels={{ pin: "Pin", rename: "Rename", openInFolder: "Open folder", delete: "Delete" }}
				onClose={vi.fn()}
				onDelete={onDelete}
				onOpenInFolder={vi.fn()}
				onRename={onRename}
				onTogglePin={vi.fn()}
				x={10}
				y={10}
			/>,
		);

		fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
		fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
		expect(onRename).toHaveBeenCalledOnce();
		expect(onDelete).toHaveBeenCalledOnce();
	});

	it("copies the session id from active and archived menus", () => {
		const copied: string[] = [];
		const onCopySessionId = (): void => {
			copied.push("proj-1");
		};
		const labels = {
			pin: "Pin",
			rename: "Rename",
			openInFolder: "Open folder",
			copySessionId: "Copy project session ID",
			archive: "Archive",
			delete: "Delete",
		};
		const { rerender } = render(
			<SessionContextMenuView
				canDelete
				canRename
				labels={labels}
				onClose={vi.fn()}
				onCopySessionId={onCopySessionId}
				onDelete={vi.fn()}
				onOpenInFolder={vi.fn()}
				onRename={vi.fn()}
				onTogglePin={vi.fn()}
				x={10}
				y={10}
			/>,
		);

		fireEvent.click(screen.getByRole("menuitem", { name: "Copy project session ID" }));
		expect(copied).toEqual(["proj-1"]);

		rerender(
			<SessionContextMenuView
				archived
				canDelete
				canRename
				labels={{ ...labels, archive: "Unarchive" }}
				onClose={vi.fn()}
				onCopySessionId={onCopySessionId}
				onDelete={vi.fn()}
				onOpenInFolder={vi.fn()}
				onRename={vi.fn()}
				onToggleArchive={vi.fn()}
				onTogglePin={vi.fn()}
				x={10}
				y={10}
			/>,
		);
		expect(screen.queryByRole("menuitem", { name: "Rename" })).toBeNull();
		fireEvent.click(screen.getByRole("menuitem", { name: "Copy project session ID" }));
		expect(copied).toEqual(["proj-1", "proj-1"]);
	});

	it("hides the folder action for a session with no counterpart on this computer", () => {
		// 远程（SSH）项目下的会话：工作目录在那台机器上，点了只会毫无反应。
		render(
			<SessionContextMenuView
				canDelete
				canOpenInFolder={false}
				canRename
				labels={{ pin: "Pin", rename: "Rename", openInFolder: "Open folder", delete: "Delete" }}
				onClose={vi.fn()}
				onDelete={vi.fn()}
				onOpenInFolder={vi.fn()}
				onRename={vi.fn()}
				onTogglePin={vi.fn()}
				x={10}
				y={10}
			/>,
		);

		expect(screen.queryByRole("menuitem", { name: "Open folder" })).toBeNull();
		expect(screen.queryByRole("menuitem", { name: "Rename" })).not.toBeNull();
		expect(screen.queryByRole("menuitem", { name: "Pin" })).not.toBeNull();
	});
});
