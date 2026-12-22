// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { TeamQueueCard } from "./TeamQueueCard";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

it("renders each queued message with its display text", () => {
	render(
		<TeamQueueCard
			items={[{ id: "r1", displayText: "first" }, { id: "r2", displayText: "second" }]}
			onSendNow={vi.fn()}
			onRecall={vi.fn()}
			onRemove={vi.fn()}
		/>,
	);
	expect(screen.getByText("first")).toBeTruthy();
	expect(screen.getByText("second")).toBeTruthy();
});

it("wires send-now, recall and remove to the matching callbacks", async () => {
	const onSendNow = vi.fn();
	const onRecall = vi.fn();
	const onRemove = vi.fn();
	render(
		<TeamQueueCard
			items={[{ id: "r1", displayText: "first" }]}
			onSendNow={onSendNow}
			onRecall={onRecall}
			onRemove={onRemove}
		/>,
	);
	const user = userEvent.setup();
	await user.click(screen.getByRole("button", { name: "inputBar.drawer.queueSendNow" }));
	await user.click(screen.getByRole("button", { name: "inputBar.drawer.queueEdit" }));
	await user.click(screen.getByRole("button", { name: "inputBar.drawer.queueDelete" }));
	expect(onSendNow).toHaveBeenCalledWith("r1");
	expect(onRecall).toHaveBeenCalledWith("r1");
	expect(onRemove).toHaveBeenCalledWith("r1");
});

it("shows the empty label when there is nothing queued", () => {
	render(<TeamQueueCard items={[]} onSendNow={vi.fn()} onRecall={vi.fn()} onRemove={vi.fn()} />);
	expect(screen.getByText("inputBar.drawer.queueEmpty")).toBeTruthy();
});
