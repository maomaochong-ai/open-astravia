// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SelectionToolbar } from "../src/canvas/SelectionToolbar";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({
		t: (key: string, values?: { count?: number }) =>
			values?.count !== undefined ? `${key}:${values.count}` : key,
	}),
}));

vi.mock("@astravia-org/ui", () => ({
	Button: ({ children, onClick, title, ...rest }: Record<string, unknown>) => (
		<button type="button" onClick={onClick as never} title={title as string} {...rest}>
			{children as never}
		</button>
	),
	DropdownMenu: ({ children }: { children?: unknown }) => <div>{children as never}</div>,
	DropdownMenuTrigger: ({ children }: { children?: unknown }) => <div>{children as never}</div>,
	DropdownMenuContent: ({ children }: { children?: unknown }) => <div>{children as never}</div>,
	DropdownMenuItem: ({ children }: { children?: unknown }) => <div>{children as never}</div>,
}));

function renderToolbar(nodeIds: readonly string[], overrides: Record<string, unknown> = {}) {
	const props = {
		nodeIds,
		allLocked: false,
		onAlign: vi.fn(),
		onLayout: vi.fn(),
		onRunSelected: vi.fn(),
		onDuplicate: vi.fn(),
		onDelete: vi.fn(),
		onToggleLock: vi.fn(),
		onClearSelection: vi.fn(),
		...overrides,
	};
	const result = render(<SelectionToolbar {...props} />);
	return { ...props, ...result };
}

describe("SelectionToolbar", () => {
	afterEach(cleanup);

	it("does not render with zero or one selected node", () => {
		const { container: empty } = renderToolbar([]);
		expect(empty.querySelector(".otv-multiselect-bar")).toBeNull();
		cleanup();
		const { container: single } = renderToolbar(["a"]);
		expect(single.querySelector(".otv-multiselect-bar")).toBeNull();
	});

	it("renders an accessible toolbar with run selected, upstream separators and actions", () => {
		const { container, onClearSelection, onDelete, onDuplicate, onRunSelected, onToggleLock, onLayout } = renderToolbar([
			"a",
			"b",
		]);
		const toolbar = container.querySelector(".otv-multiselect-bar") as HTMLElement;
		expect(toolbar).toBeTruthy();
		expect(toolbar.className).toContain("nowheel");
		expect(toolbar.className).toContain("nodrag");
		expect(toolbar.getAttribute("role")).toBe("toolbar");
		expect(toolbar.getAttribute("aria-label")).toBe("selection.toolbarLabel");
		expect(toolbar.querySelector(".otv-multiselect-badge")?.textContent).toBe("selection.count:2");
		expect(toolbar.querySelectorAll(".otv-multiselect-sep").length).toBeGreaterThan(0);

		fireEvent.click(screen.getByRole("button", { name: "selection.clear" }));
		expect(onClearSelection).toHaveBeenCalledOnce();

		fireEvent.click(screen.getByRole("button", { name: "selection.layout.row" }));
		expect(onLayout).toHaveBeenCalledWith("row");
		fireEvent.click(screen.getByRole("button", { name: "selection.runSelected" }));
		expect(onRunSelected).toHaveBeenCalledOnce();
		fireEvent.click(screen.getByTitle("action.duplicateNodes"));
		expect(onDuplicate).toHaveBeenCalledOnce();
		fireEvent.click(screen.getByTitle("action.deleteNodes"));
		expect(onDelete).toHaveBeenCalledOnce();
		fireEvent.click(screen.getByTitle("action.lockNodes"));
		expect(onToggleLock).toHaveBeenCalledOnce();
	});

	it("disables batch delete when every selected node is locked", () => {
		renderToolbar(["a", "b"], { allLocked: true });
		expect((screen.getByTitle("action.lockedNodeDeleteHint") as HTMLButtonElement).disabled).toBe(true);
	});
});
