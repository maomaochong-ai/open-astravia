// @vitest-environment jsdom
import { pluginToolCallSlotsAtom, type ToolCallBlock } from "@shared/store/atoms";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createStore, Provider } from "jotai";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("react-i18next", async (importOriginal) => ({
	...(await importOriginal<object>()),
	useTranslation: () => ({ t: (key: string) => key }),
}));

import { WorkSegmentRenderer } from "./WorkSegmentRenderer";

vi.stubGlobal(
	"ResizeObserver",
	class {
		disconnect(): void {}
		observe(): void {}
		unobserve(): void {}
	},
);

afterEach(cleanup);

it("draws a foldable plugin view as a row of the work process: hidden until it opens, then usable in one click", async () => {
	const user = userEvent.setup();
	const opened: string[] = [];
	const store = createStore();
	store.set(pluginToolCallSlotsAtom, [
		{
			pluginId: "demo",
			slotId: "demo:row",
			toolName: "demo_create",
			component: ({ toolCall }) => (
				<button type="button" onClick={() => opened.push(toolCall.toolCallId)}>
					Open demo
				</button>
			),
			foldable: true,
		},
	]);
	const block: ToolCallBlock = {
		type: "tool_call",
		toolCallId: "c1",
		toolName: "demo_create",
		args: {},
		status: "success",
		result: '{"note":"MODEL-ONLY"}',
	};
	render(
		<Provider store={store}>
			<WorkSegmentRenderer segment={{ type: "tool_group", blocks: [block] }} />
		</Provider>,
	);
	expect(screen.queryByRole("button", { name: "Open demo" })).toBeNull();

	await user.click(screen.getByRole("button"));
	await user.click(screen.getByRole("button", { name: "Open demo" }));
	expect(opened).toEqual(["c1"]);
	expect(screen.queryByText(/MODEL-ONLY/)).toBeNull();
});
