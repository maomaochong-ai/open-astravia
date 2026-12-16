// @vitest-environment jsdom

import { getDefaultStore } from "jotai";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inputValueAtom } from "@shared/store/atoms";
import { messageQueueBySessionAtom } from "@shared/store/message-queue-atoms";
import { QueueCard } from "./QueueCard";

vi.mock("@astravia-org/theme-ui/chat/QueueCardView", () => ({
	QueueCardView: (props: {
		items: readonly { id: string; displayText: string }[];
		onEdit: (id: string) => void;
	}) => (
		<div>
			<span data-testid="queue-count">{props.items.length}</span>
			{props.items.map((item) => (
				<button key={item.id} type="button" onClick={() => props.onEdit(item.id)}>
					edit:{item.displayText}
				</button>
			))}
		</div>
	),
}));

const store = getDefaultStore();
const recallQueuedMessage = vi.fn();

beforeEach(() => {
	recallQueuedMessage.mockReset();
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: { session: { recallQueuedMessage } },
	});
	store.set(inputValueAtom, "");
	store.set(
		messageQueueBySessionAtom,
		new Map([["runtime-1", [{ id: "q1", displayText: "把超时降到 8 秒", behavior: "followUp", kind: "message" }]]]),
	);
});

afterEach(() => {
	cleanup();
});

describe("QueueCard recall target", () => {
	it("hands a recalled message to the caller's draft instead of the global composer", async () => {
		recallQueuedMessage.mockResolvedValue({ id: "q1", text: "把超时降到 8 秒" });
		const applyDraft = vi.fn();
		const hasDraft = vi.fn(() => false);
		render(
			<QueueCard
				runtimeId="runtime-1"
				onSendNow={() => undefined}
				recallTarget={{ hasDraft, applyDraft }}
			/>,
		);

		screen.getByText(/edit:把超时降到 8 秒/).click();

		await vi.waitFor(() => expect(applyDraft).toHaveBeenCalledTimes(1));
		expect(applyDraft.mock.calls[0]?.[0]?.text).toContain("把超时降到 8 秒");
		// 团队会话的草稿不住在全局输入框里：这里必须保持空，否则会污染单会话输入框。
		expect(store.get(inputValueAtom)).toBe("");
	});

	it("asks before overwriting a draft that the caller already holds", async () => {
		recallQueuedMessage.mockResolvedValue({ id: "q1", text: "把超时降到 8 秒" });
		const applyDraft = vi.fn();
		render(
			<QueueCard
				runtimeId="runtime-1"
				onSendNow={() => undefined}
				recallTarget={{ hasDraft: () => true, applyDraft }}
			/>,
		);

		screen.getByText(/edit:把超时降到 8 秒/).click();

		// 已有内容时先弹确认，不直接覆盖。
		expect(applyDraft).not.toHaveBeenCalled();
		expect(recallQueuedMessage).not.toHaveBeenCalled();
	});
});
