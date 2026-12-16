// @vitest-environment jsdom
import type { ToolCallBlock } from "@shared/store/atoms";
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

import { EmbeddedToolCallBlockView, ToolCallBlockViewHost } from "./ToolCallBlock";

class TestResizeObserver implements ResizeObserver {
	disconnect(): void {}
	observe(): void {}
	unobserve(): void {}
}

vi.stubGlobal("ResizeObserver", TestResizeObserver);

afterEach(cleanup);

function Wrapper({ children }: { children: ReactNode }) {
	return <Provider store={createStore()}>{children}</Provider>;
}

const code = Array.from({ length: 12 }, (_, i) => `const line${i} = ${i};`).join("\n");

function block(overrides: Partial<ToolCallBlock> = {}): ToolCallBlock {
	return {
		type: "tool_call",
		toolCallId: "cm-1",
		toolName: "codemode",
		args: { description: "count lines", code },
		status: "error",
		isError: true,
		result: "partial output\nScript error: boom",
		uiDetails: {
			codemode: {
				kind: "codemode",
				durationMs: 1600,
				calls: [
					{ toolName: "read", inputPreview: '{"path":"a.ts"}', status: "ok", durationMs: 12, summary: "FILE-SUMMARY", resultTokens: 4000 },
					{ toolName: "bash", inputPreview: '{"command":"nope"}', status: "error", durationMs: 1500, summary: "exit 127", resultTokens: 8 },
				],
				tokens: { returned: 10, script: 98 },
				error: { kind: "script", message: "boom is not defined" },
			},
		},
		...overrides,
	};
}

describe("codemode entry card", () => {
	it("stands as one flat button with the title, call count, duration and state instead of a tool row", () => {
		render(<ToolCallBlockViewHost block={block()} />, { wrapper: Wrapper });

		const entry = screen.getByRole("button", { name: /count lines/ });
		expect(entry.className).not.toMatch(/\bborder\b/);
		expect(within(entry).getByText("Codemode")).toBeTruthy();
		expect(within(entry).queryByText("codemodeTurn.badge")).toBeNull();
		expect(within(entry).getByText("codemodeTurn.calls(2) · 1.6s")).toBeTruthy();
		expect(within(entry).getByText("codemodeTurn.state.failed")).toBeTruthy();
		// The generic tool row's name and chevron are not drawn, and nothing is open yet.
		expect(screen.queryByText("toolLabel.codemode")).toBeNull();
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(screen.queryByText(/const line0/)).toBeNull();
	});

	it("opens a stage with the whole script, every call, the error and what the model got back", async () => {
		render(<EmbeddedToolCallBlockView block={block()} />, { wrapper: Wrapper });
		await userEvent.click(screen.getByRole("button", { name: /count lines/ }));

		const stage = screen.getByRole("dialog");
		expect(within(stage).getByText("Codemode")).toBeTruthy();
		expect(within(stage).queryByText("codemodeTurn.badge")).toBeNull();
		expect(within(stage).getByText("count lines", { selector: "p" })).toBeTruthy();
		// Highlighting splits the script into token spans, so read it as text.
		expect(stage.textContent).toContain("const line0 = 0;");
		expect(stage.textContent).toContain("const line11 = 11;");
		expect(within(stage).getByText("a.ts")).toBeTruthy();
		expect(within(stage).getByText("nope")).toBeTruthy();
		// A failed call shows its summary right away; a successful one keeps it behind the row.
		expect(within(stage).getByText("exit 127")).toBeTruthy();
		expect(within(stage).getByText("FILE-SUMMARY").closest("details")?.open).toBe(false);
		expect(within(stage).getByText("codemodeView.errorKind.script")).toBeTruthy();
		expect(within(stage).getByText(": boom is not defined")).toBeTruthy();
		expect(within(stage).getByText(/partial output/)).toBeTruthy();
		// Facts: one round trip for both calls, and the estimate net of what came back and the script.
		expect(within(stage).getByText("codemodeStage.roundTripsValue(1,2)")).toBeTruthy();
		expect(within(stage).getByText("codemodeStage.tokens(3900,3.9k)")).toBeTruthy();
		expect(within(stage).getByText("codemodeStage.keptOutNote(codemodeStage.tokens(4008,4k),codemodeStage.tokens(10,10),codemodeStage.tokens(98,98))")).toBeTruthy();

		await userEvent.click(within(stage).getByRole("button", { name: "codemodeStage.close" }));
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("shows a call's full arguments and result in their own scrolling boxes, and says what was not kept", async () => {
		const longResult = `${"row\n".repeat(400)}LAST-ROW`;
		const base = block();
		render(
			<EmbeddedToolCallBlockView
				block={{
					...base,
					uiDetails: {
						codemode: {
							kind: "codemode",
							durationMs: 10,
							calls: [
								{
									toolName: "web_fetch",
									inputPreview: '{"url":"https://a.dev","maxChars":9000}',
									status: "ok",
									durationMs: 5,
									summary: longResult,
									summaryOmittedChars: 1234,
									resultTokens: 500,
								},
							],
						},
					},
				}}
			/>,
			{ wrapper: Wrapper },
		);
		await userEvent.click(screen.getByRole("button", { name: /count lines/ }));
		await userEvent.click(screen.getByText("https://a.dev"));

		const args = screen.getByRole("region", { name: "codemodeView.callArguments" });
		expect(args.textContent).toBe('{\n  "url": "https://a.dev",\n  "maxChars": 9000\n}');
		const result = screen.getByRole("region", { name: "codemodeView.callResult" });
		expect(result.textContent).toBe(longResult);
		for (const box of [args, result]) {
			expect(box.className).toMatch(/max-h-/);
			expect(box.className).toContain("overflow-auto");
			// Reachable by keyboard, so the rest can be scrolled to without a pointer.
			expect(box.tabIndex).toBe(0);
		}
		expect(screen.getAllByText(/codemodeView.omittedChars/)).toHaveLength(1);
		expect(screen.getByText("codemodeView.omittedChars(1234,1,234)")).toBeTruthy();
	});

	it("says so when an older version kept only the beginning of a call's result", async () => {
		render(
			<EmbeddedToolCallBlockView
				block={block({
					uiDetails: {
						codemode: {
							kind: "codemode",
							durationMs: 10,
							calls: [
								{
									toolName: "web_fetch",
									inputPreview: '{"url":"https://a.dev"}',
									status: "ok",
									durationMs: 5,
									summary: "x".repeat(200),
									resultTokens: 124,
								},
							],
						},
					},
				})}
			/>,
			{ wrapper: Wrapper },
		);
		await userEvent.click(screen.getByRole("button", { name: /count lines/ }));
		expect(screen.getAllByText("codemodeView.legacyCut")).toHaveLength(1);
	});

	it("shows the current phase while the script is running, with no call count yet", () => {
		render(
			<EmbeddedToolCallBlockView
				block={block({ status: "pending", isError: undefined, result: undefined, uiDetails: undefined, currentPhase: "Running bash" })}
			/>,
			{ wrapper: Wrapper },
		);
		const entry = screen.getByRole("button", { name: /count lines/ });
		expect(within(entry).getByText("Running bash")).toBeTruthy();
		expect(within(entry).queryByText(/codemodeTurn.calls/)).toBeNull();
	});

	it("renders a script that made no calls and printed nothing in its stage", async () => {
		render(
			<EmbeddedToolCallBlockView
				block={block({
					status: "success",
					isError: false,
					result: "",
					args: { code: "1+1" },
					uiDetails: { codemode: { kind: "codemode", calls: [], durationMs: 3 } },
				})}
			/>,
			{ wrapper: Wrapper },
		);
		await userEvent.click(screen.getByRole("button", { name: /1\+1/ }));
		expect(screen.getByText("codemodeView.noCalls")).toBeTruthy();
		expect(screen.getByText("codemodeView.noOutput")).toBeTruthy();
	});

	it("in an export draws script, calls and output inline with no button", () => {
		render(<EmbeddedToolCallBlockView block={block()} exportMode />, { wrapper: Wrapper });
		expect(screen.queryByRole("button")).toBeNull();
		expect(document.body.textContent).toContain("const line11 = 11;");
		expect(screen.getByText("a.ts")).toBeTruthy();
		expect(screen.getByText(/partial output/)).toBeTruthy();
		expect(screen.getByText(": boom is not defined")).toBeTruthy();
	});
});
