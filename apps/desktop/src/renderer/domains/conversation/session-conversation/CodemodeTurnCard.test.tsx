// @vitest-environment jsdom
import type { ToolCallBlock } from "@shared/store/atoms";
import { chatMessagesAtom, type ChatConversationItem } from "@shared/store/chat-atoms";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createStore, Provider } from "jotai";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({
		t: (key: string, values?: Record<string, unknown>) =>
			values ? `${key}(${Object.values(values).join(",")})` : key,
	}),
}));

import { CodemodeTurnCard } from "./CodemodeTurnCard";

class TestResizeObserver implements ResizeObserver {
	disconnect(): void {}
	observe(): void {}
	unobserve(): void {}
}

vi.stubGlobal("ResizeObserver", TestResizeObserver);

afterEach(cleanup);

type Call = { toolName: string; inputPreview: string; status: "ok" | "error"; durationMs: number; summary: string; resultTokens: number };

function call(path: string, resultTokens: number, status: Call["status"] = "ok"): Call {
	return { toolName: "read", inputPreview: JSON.stringify({ path }), status, durationMs: 10, summary: "", resultTokens };
}

function codemode(id: string, description: string, calls: Call[], overrides: Partial<ToolCallBlock> = {}): ToolCallBlock {
	return {
		type: "tool_call",
		toolCallId: id,
		toolName: "codemode",
		args: { description, code: "return 1" },
		status: "success",
		result: "x".repeat(100),
		uiDetails: { codemode: { kind: "codemode", calls, durationMs: 800 } },
		...overrides,
	};
}

function feed(...blocks: ToolCallBlock[]): ChatConversationItem[] {
	return [
		{ kind: "user", id: "u1", role: "user", deliveryPhase: "completed", text: "go" },
		{ kind: "agent", id: "a1", role: "assistant", phase: "completed", blocks },
	] as ChatConversationItem[];
}

function renderCard(items: ChatConversationItem[]) {
	const store = createStore();
	store.set(chatMessagesAtom, items);
	const wrapper = ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>;
	return render(<CodemodeTurnCard />, { wrapper });
}

describe("CodemodeTurnCard", () => {
	it("renders nothing when the latest turn has no codemode call", () => {
		const { container } = renderCard(feed({ ...codemode("c1", "x", []), toolName: "read" }));
		expect(container.textContent).toBe("");
	});

	it("ignores codemode calls of an earlier turn", () => {
		const items = [...feed(codemode("old", "old run", [])), ...feed()].map((item, index) => ({ ...item, id: `i${index}` }));
		const { container } = renderCard(items as ChatConversationItem[]);
		expect(container.textContent).toBe("");
	});

	it("sums the turn up on one short line with the experimental badge", () => {
		const { container } = renderCard(
			feed(codemode("c1", "read two files", [call("a.ts", 30000)]), codemode("c2", "count lines", [call("b.ts", 18200)])),
		);

		const summary = screen.getByRole("button");
		expect(summary.textContent).toBe("codemodeTurn.donePrefix(2)CodemodecodemodeTurn.suffix(2)codemodeTurn.badge");
		expect(summary.className).toMatch(/\binline-flex\b/);
		expect(container.innerHTML).not.toMatch(/\bborder(-|\b)|\bbg-card|\bdivide-/);
		expect(screen.queryByText("read two files")).toBeNull();
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("counts failed scripts in the total without calling them out on the card", () => {
		renderCard(
			feed(
				codemode("c1", "first", []),
				codemode("c2", "second", [], {
					status: "error",
					isError: true,
					uiDetails: { codemode: { kind: "codemode", calls: [], durationMs: 5, error: { kind: "script", message: "boom" } } },
				}),
			),
		);
		expect(screen.getByRole("button").textContent).toBe("codemodeTurn.donePrefix(2)CodemodecodemodeTurn.suffix(2)codemodeTurn.badge");
	});

	it("opens every script of the turn on one stage, with its calls and error", async () => {
		renderCard(
			feed(
				codemode("c1", "first", [call("one.ts", 10)]),
				codemode("c2", "second", [call("two.ts", 10, "error")], {
					status: "error",
					isError: true,
					uiDetails: {
						codemode: {
							kind: "codemode",
							calls: [call("two.ts", 10, "error")],
							durationMs: 1600,
							error: { kind: "script", message: "boom" },
						},
					},
				}),
			),
		);

		await userEvent.click(screen.getByRole("button"));
		const stage = screen.getByRole("dialog");
		expect(within(stage).getByText("first")).toBeTruthy();
		expect(within(stage).getByText("second")).toBeTruthy();
		expect(within(stage).getByText("one.ts")).toBeTruthy();
		expect(within(stage).getByText("two.ts")).toBeTruthy();
		expect(within(stage).getByText(": boom")).toBeTruthy();
		expect(within(stage).getByText("codemodeStage.turnDescription(2)")).toBeTruthy();

		await userEvent.click(within(stage).getByRole("button", { name: "codemodeStage.close" }));
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("says a script is still running", () => {
		renderCard(feed(codemode("c1", "working", [], { status: "pending", result: undefined, uiDetails: undefined })));
		expect(screen.getByText("codemodeTurn.runningPrefix")).toBeTruthy();
		expect(screen.queryByText(/codemodeTurn.donePrefix/)).toBeNull();
	});
});
