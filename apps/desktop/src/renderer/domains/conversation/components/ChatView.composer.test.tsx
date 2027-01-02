// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const connectorRender = vi.hoisted(() => vi.fn());

vi.mock("./input-bar/DefaultInputBarConnector", () => ({
	DefaultInputBarConnector: (props: {
		contentWidth?: string;
		cardDecor?: ComponentType<{ readonly topConnected: boolean }>;
	}) => {
		connectorRender(props);
		const CardDecor = props.cardDecor;
		return <div data-testid="composer">{CardDecor ? <CardDecor topConnected={false} /> : null}</div>;
	},
}));

vi.mock("./chat-view/DefaultChatView", () => ({
	ChatComposer: ({ children }: { children: ReactNode }) => <div>{children}</div>,
	DefaultChatView: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

vi.mock("@shared/hooks/useHeroOrnament", () => ({
	useHeroOrnament: () => ({ ornament: { kind: "builtin", id: "maomao-winter" } }),
}));

import { DefaultChatComposer } from "./ChatView";
import { ConversationWinterComposerDecor } from "./new-session/ornament/WinterComposerDecor";

afterEach(() => {
	cleanup();
	connectorRender.mockReset();
});

describe("DefaultChatComposer", () => {
	it("does not redraw when the surrounding message view rerenders with stable actions", () => {
		const props = {
			onAbort: vi.fn(async () => undefined),
			onSend: vi.fn(async () => undefined),
			onSendQueued: vi.fn(async () => undefined),
			cwdOverride: "C:/workspace",
		};
		const { rerender } = render(<DefaultChatComposer {...props} />);
		expect(connectorRender).toHaveBeenCalledTimes(1);
		expect(connectorRender).toHaveBeenLastCalledWith(
			expect.objectContaining({
				contentWidth: "message",
				cardDecor: ConversationWinterComposerDecor,
			}),
		);

		rerender(<DefaultChatComposer {...props} />);
		expect(connectorRender).toHaveBeenCalledTimes(1);

		rerender(<DefaultChatComposer {...props} cwdOverride="C:/other" />);
		expect(connectorRender).toHaveBeenCalledTimes(2);
	});

	it("已有会话输入框挂载两角冰霜（含明暗主题图），不显示顶边积雪", () => {
		render(
			<DefaultChatComposer
				onAbort={vi.fn(async () => undefined)}
				onSend={vi.fn(async () => undefined)}
				onSendQueued={vi.fn(async () => undefined)}
				cwdOverride="C:/workspace"
			/>,
		);

		expect(screen.getByTestId("winter-composer-decor")).toBeTruthy();
		expect(screen.queryByTestId("winter-snow")).toBeNull();
		const corners = screen.getAllByTestId("winter-frost");
		expect(corners).toHaveLength(2);
		for (const corner of corners) {
			expect(corner.querySelector('[data-testid="winter-frost-light"]')?.className).toContain("dark:hidden");
			expect(corner.querySelector('[data-testid="winter-frost-dark"]')?.className).toContain("dark:block");
		}
	});
});
