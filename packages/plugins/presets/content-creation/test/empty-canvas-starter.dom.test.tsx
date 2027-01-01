// @vitest-environment jsdom

import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EmptyCanvasStarter } from "../src/canvas/NodeLibrary";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ locale: "en", t: (key: string) => key }),
}));

describe("EmptyCanvasStarter", () => {
	afterEach(cleanup);

	it("centers inside the visible stage when the rail/drawer reserves a left offset", () => {
		const { getByTestId } = render(
			<EmptyCanvasStarter onAdd={() => undefined} onOpenAssets={() => undefined} offsetLeft="390px" />,
		);
		const overlay = getByTestId("empty-canvas-starter");
		expect(overlay.style.left).toBe("390px");
	});

	it("opens the canvas menu when a card is right-clicked", () => {
		const onContextMenu = vi.fn();
		const { getByTestId } = render(
			<EmptyCanvasStarter
				onAdd={() => undefined}
				onOpenAssets={() => undefined}
				onContextMenu={onContextMenu}
			/>,
		);
		const card = getByTestId("empty-card-image");
		const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 320, clientY: 240 });
		fireEvent(card, event);
		expect(event.defaultPrevented).toBe(true);
		expect(onContextMenu).toHaveBeenCalledWith(320, 240);

		onContextMenu.mockClear();
		const icon = card.querySelector("span") as HTMLElement;
		const childEvent = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 340, clientY: 260 });
		fireEvent(icon, childEvent);
		expect(childEvent.defaultPrevented).toBe(true);
		expect(onContextMenu).toHaveBeenCalledWith(340, 260);
	});
});
