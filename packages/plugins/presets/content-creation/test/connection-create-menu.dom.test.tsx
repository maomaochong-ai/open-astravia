// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConnectionCreateMenu } from "../src/canvas/ConnectionCreateMenu";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

describe("ConnectionCreateMenu", () => {
	afterEach(cleanup);

	it("renders the reference-style generation list with compatible, disabled and tool entries", () => {
		const onSelect = vi.fn();
		const onOpenTool = vi.fn();
		const onClose = vi.fn();
		render(
			<ConnectionCreateMenu
				left={20}
				top={30}
				kinds={["prompt", "script", "image-generator", "video-generator", "stage3d", "editor", "director", "output"]}
				onSelect={onSelect}
				onOpenTool={onOpenTool}
				onClose={onClose}
			/>,
		);

		expect(screen.getByText("connectionMenu.title")).toBeTruthy();
		expect(screen.getByText("connectionMenu.item.audio").closest("button")?.disabled).toBe(true);

		fireEvent.click(screen.getByText("connectionMenu.item.image"));
		expect(onSelect).toHaveBeenCalledWith("image-generator", undefined);

		fireEvent.click(screen.getByText("connectionMenu.item.script"));
		expect(onSelect).toHaveBeenCalledWith("script", "connectionMenu.item.script");

		fireEvent.click(screen.getByText("connectionMenu.item.editor"));
		expect(onSelect).toHaveBeenCalledWith("editor", "studio.editor.nodeName");

		fireEvent.click(screen.getByText("connectionMenu.item.director"));
		expect(onSelect).toHaveBeenCalledWith("director", "connectionMenu.item.directorNode");

		fireEvent.click(screen.getByText("connectionMenu.item.studio3d"));
		expect(onSelect).toHaveBeenCalledWith("stage3d", "studio.d3d.nodeName");
		expect(onOpenTool).not.toHaveBeenCalled();
	});

	it("supports menu keyboard navigation and Escape", () => {
		const onClose = vi.fn();
		render(
			<ConnectionCreateMenu
				left={0}
				top={0}
				kinds={["prompt", "image-generator", "video-generator", "stage3d", "editor"]}
				onSelect={vi.fn()}
				onOpenTool={vi.fn()}
				onClose={onClose}
			/>,
		);
		const menu = screen.getByTestId("connection-create-menu");
		expect(document.activeElement).toBe(menu);
		const items = Array.from(menu.querySelectorAll<HTMLButtonElement>(".otv-quick-connect-item:not([disabled])"));
		expect(items.length).toBeGreaterThan(1);
		fireEvent.keyDown(menu, { key: "ArrowDown" });
		expect(document.activeElement).toBe(items[0]);
		fireEvent.keyDown(menu, { key: "End" });
		expect(document.activeElement).toBe(items[items.length - 1]);
		fireEvent.keyDown(menu, { key: "Home" });
		expect(document.activeElement).toBe(items[0]);
		fireEvent.keyDown(menu, { key: "Escape" });
		expect(onClose).toHaveBeenCalled();
	});
});
