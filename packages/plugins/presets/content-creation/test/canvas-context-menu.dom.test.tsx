// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EdgeCanvasContextMenu, NodeCanvasContextMenu } from "../src/canvas/CanvasContextMenu";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key, locale: "zh" }),
}));

describe("CanvasContextMenu keyboard navigation", () => {
	afterEach(cleanup);

	it("focuses the menu on open and moves focus with arrow keys / Home / End", () => {
		render(
			<NodeCanvasContextMenu
				left={10}
				top={20}
				locked={false}
				onDuplicate={vi.fn()}
				onBranchNode={vi.fn()}
				onToggleLock={vi.fn()}
				onDelete={vi.fn()}
			/>,
		);
		const menu = screen.getByTestId("canvas-context-menu");
		expect(document.activeElement).toBe(menu);
		const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
		expect(items).toHaveLength(4);

		fireEvent.keyDown(menu, { key: "ArrowDown" });
		expect(document.activeElement).toBe(items[0]);
		fireEvent.keyDown(menu, { key: "ArrowDown" });
		expect(document.activeElement).toBe(items[1]);
		fireEvent.keyDown(menu, { key: "ArrowUp" });
		expect(document.activeElement).toBe(items[0]);
		fireEvent.keyDown(menu, { key: "End" });
		expect(document.activeElement).toBe(items[3]);
		fireEvent.keyDown(menu, { key: "Home" });
		expect(document.activeElement).toBe(items[0]);
	});

	it("invokes branch, duplicate and delete actions from the node context menu", () => {
		const onDuplicate = vi.fn();
		const onBranchNode = vi.fn();
		const onDelete = vi.fn();
		render(
			<NodeCanvasContextMenu
				left={0}
				top={0}
				locked={false}
				onDuplicate={onDuplicate}
				onBranchNode={onBranchNode}
				onToggleLock={vi.fn()}
				onDelete={onDelete}
			/>,
		);
		fireEvent.click(screen.getByTestId("context-action-branch"));
		expect(onBranchNode).toHaveBeenCalledOnce();
		expect(screen.getByTestId("context-action-branch").textContent).toContain("action.branchNode");
		fireEvent.click(screen.getByTestId("context-action-duplicate"));
		expect(onDuplicate).toHaveBeenCalledOnce();
		fireEvent.click(screen.getByTestId("context-action-delete"));
		expect(onDelete).toHaveBeenCalledOnce();
	});

	it("closes on outside pointerdown but stays open for clicks inside the menu", () => {
		const onClose = vi.fn();
		render(<NodeCanvasContextMenu left={0} top={0} locked={false} onDuplicate={vi.fn()} onToggleLock={vi.fn()} onDelete={vi.fn()} onClose={onClose} />);
		const menu = screen.getByTestId("canvas-context-menu");
		fireEvent.pointerDown(menu);
		expect(onClose).not.toHaveBeenCalled();
		fireEvent.pointerDown(document.body);
		expect(onClose).toHaveBeenCalledOnce();
	});

	it("closes on Escape", () => {
		const onClose = vi.fn();
		render(<EdgeCanvasContextMenu left={0} top={0} onDelete={vi.fn()} onClose={onClose} />);
		fireEvent.keyDown(screen.getByTestId("canvas-context-menu"), { key: "Escape" });
		expect(onClose).toHaveBeenCalledOnce();
	});

	it("invokes the item action on click", () => {
		const onDelete = vi.fn();
		render(<NodeCanvasContextMenu left={0} top={0} locked={false} onDuplicate={vi.fn()} onToggleLock={vi.fn()} onDelete={onDelete} />);
		fireEvent.click(screen.getByTestId("context-action-delete"));
		expect(onDelete).toHaveBeenCalledOnce();
	});

	it("disables deleting a locked node from the context menu", () => {
		const onDelete = vi.fn();
		render(<NodeCanvasContextMenu left={0} top={0} locked onDuplicate={vi.fn()} onToggleLock={vi.fn()} onDelete={onDelete} />);
		const deleteItem = screen.getByTestId("context-action-delete") as HTMLButtonElement;
		expect(deleteItem.disabled).toBe(true);
		expect(deleteItem.getAttribute("title")).toBe("action.lockedNodeDeleteHint");
		fireEvent.click(deleteItem);
		expect(onDelete).not.toHaveBeenCalled();
	});
});
