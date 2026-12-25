// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HelpDialog, ShortcutsDialog } from "../src/canvas/CanvasInfoDialogs";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

describe("ShortcutsDialog", () => {
	afterEach(cleanup);

	it("renders the supplied canvas keybindings instead of defaults", () => {
		render(
			<ShortcutsDialog
				bindings={{
					selectAll: "ctrl+shift+a",
					deleteSelection: "delete",
					deleteSelectionAlternative: "backspace",
					undo: "ctrl+z",
					redo: "ctrl+shift+z",
					redoAlternative: "ctrl+y",
					fitView: "ctrl+0",
					zoomReset: "ctrl+1",
					zoomIn: "ctrl+=",
					zoomOut: "ctrl+-",
					selectTool: "v",
					panTool: "h",
					autoLayout: "shift+l",
					duplicateSelection: "ctrl+d",
					copySelection: "ctrl+c",
					pasteSelection: "ctrl+v",
				}}
				onClose={vi.fn()}
			/>,
		);

		expect(screen.getByText("ctrl+shift+a")).toBeTruthy();
		expect(screen.queryByText("mod+a")).toBeNull();
		expect(screen.getByText("canvas.shortcut.selectAll")).toBeTruthy();
	});

	it("focuses the dialog on open and restores focus on unmount", () => {
		const trigger = document.createElement("button");
		document.body.appendChild(trigger);
		trigger.focus();
		const { unmount } = render(<ShortcutsDialog onClose={vi.fn()} />);
		expect(document.activeElement).toBe(screen.getByTestId("canvas-info-dialog"));
		unmount();
		expect(document.activeElement).toBe(trigger);
		trigger.remove();
	});

	it("lists mouse and trackpad gesture hints", () => {
		render(<ShortcutsDialog onClose={vi.fn()} />);
		expect(screen.getByText("canvas.shortcut.group.pointer")).toBeTruthy();
		expect(screen.getByText("canvas.shortcut.spacePan")).toBeTruthy();
		expect(screen.getByText("Space + Drag")).toBeTruthy();
	});

	it("renders HelpDialog in sections", () => {
		render(<HelpDialog onClose={vi.fn()} />);
		expect(screen.getByText("canvas.dialog.help.basics.title")).toBeTruthy();
		expect(screen.getByText("canvas.dialog.help.basics.body")).toBeTruthy();
		expect(screen.getByText("canvas.dialog.help.tools.title")).toBeTruthy();
		expect(screen.getByText("canvas.dialog.help.tips.title")).toBeTruthy();
	});

	it("closes on Escape", () => {
		const onClose = vi.fn();
		render(<ShortcutsDialog onClose={onClose} />);
		fireEvent.keyDown(window, { key: "Escape" });
		expect(onClose).toHaveBeenCalledOnce();
	});
});
