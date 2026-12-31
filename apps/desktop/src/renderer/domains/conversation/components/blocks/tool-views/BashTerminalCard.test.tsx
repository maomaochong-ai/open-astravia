// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({
		t: (key: string, values?: Record<string, unknown>) =>
			values ? `${key}(${Object.values(values).join(",")})` : key,
	}),
}));

import { BashTerminalCard } from "./BashTerminalCard";

afterEach(cleanup);

function card(overrides: Partial<ComponentProps<typeof BashTerminalCard>> = {}): JSX.Element {
	return (
		<BashTerminalCard
			command="bun test"
			result={undefined}
			status="success"
			isError={false}
			startedAt={undefined}
			durationMs={undefined}
			phases={undefined}
			{...overrides}
		/>
	);
}

describe("bash terminal card", () => {
	it("follows a command from running to finished, then copies it", async () => {
		const user = userEvent.setup();
		const { rerender } = render(card({ status: "pending", startedAt: 1_000 }));
		expect(screen.getByText("bashTerminalCard.executing")).toBeTruthy();
		// The command itself appears once: the header states the status, not the command again.
		expect(screen.getAllByText(/bun test/)).toHaveLength(1);

		rerender(card({ result: "3 passed", startedAt: 1_000, durationMs: 2_500 }));
		expect(screen.getByText("bashTerminalCard.executed")).toBeTruthy();
		expect(screen.queryByText("bashTerminalCard.executing")).toBeNull();
		expect(screen.getByText("3 passed")).toBeTruthy();
		expect(screen.getByTitle(/bashTerminalCard\.metaDescription/).textContent).toMatch(/2\.5/);

		await user.click(screen.getByRole("button", { name: "bashTerminalCard.copyCommand" }));
		expect(await navigator.clipboard.readText()).toBe("bun test");
		expect(await screen.findByRole("button", { name: "copyButton.copied" })).toBeTruthy();
	});

	it("says when a command failed or was cancelled", () => {
		const { rerender } = render(card({ status: "error", isError: true, result: "exit 1" }));
		expect(screen.getByText("bashTerminalCard.failed")).toBeTruthy();
		expect(screen.getByText("exit 1")).toBeTruthy();

		rerender(card({ status: "cancelled" }));
		expect(screen.getByText("bashTerminalCard.cancelled")).toBeTruthy();
	});

	it("reports a background task's progress in the interface language", () => {
		const { rerender } = render(card({ backgroundTask: { id: "b1", status: "running", tail: "listening" } }));
		expect(screen.getByText("listening")).toBeTruthy();
		expect(screen.getByText("bashTerminalCard.backgroundRunning(b1)")).toBeTruthy();

		rerender(card({ backgroundTask: { id: "b1", status: "completed", exitCode: 0 } }));
		expect(screen.getByText("bashTerminalCard.backgroundCompleted(b1) (exit 0)")).toBeTruthy();

		rerender(card({ backgroundTask: { id: "b1", status: "killed" } }));
		expect(screen.getByText("bashTerminalCard.backgroundKilled(b1)")).toBeTruthy();

		rerender(card({ backgroundTask: { id: "b1", status: "failed", exitCode: 2 } }));
		expect(screen.getByText("bashTerminalCard.backgroundFailed(b1) (exit 2)")).toBeTruthy();
	});
});
