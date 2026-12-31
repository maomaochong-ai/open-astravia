// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { BashTerminal, type BashTerminalRootProps } from "./BashTerminalCard";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root | undefined;
const container = document.createElement("div");

afterEach(() => {
	act(() => root?.unmount());
	root = undefined;
	container.textContent = "";
});

function show(props: Partial<BashTerminalRootProps>): void {
	root ??= createRoot(container);
	act(() =>
		root?.render(
			<BashTerminal.Root
				command="bun test"
				status="success"
				headerLabel="Ran command"
				labels={{ metaDescription: "Local only" }}
				{...props}
			>
				<BashTerminal.Header>
					<BashTerminal.StatusIcon />
					<BashTerminal.HeaderLabel />
					<BashTerminal.Meta />
				</BashTerminal.Header>
				<BashTerminal.Command />
				<BashTerminal.Result />
			</BashTerminal.Root>,
		),
	);
}

describe("BashTerminal", () => {
	it("holds back output and timing until the command finishes, then keeps the details in the hint", () => {
		const timing = { startedAt: 1, startedAtLabel: "10:00:00", durationLabel: "2.5s", phasesLabel: "spawn 1s" };
		show({ ...timing, status: "pending", headerLabel: "Running", result: "partial" });
		expect(container.textContent).toBe("Runningbun test");

		show({ ...timing, result: "3 passed" });
		expect(container.textContent).toBe("Ran command2.5sbun test3 passed");
		expect(container.querySelector("[title]")?.getAttribute("title")).toBe(
			"10:00:00 · 2.5s · spawn 1s\nLocal only",
		);
	});

	it("shows when a command without a duration started", () => {
		show({ status: "cancelled", headerLabel: "Cancelled", startedAt: 1, startedAtLabel: "10:00:00" });
		expect(container.textContent).toBe("Cancelled10:00:00bun test");
	});

	it("keeps ANSI-colored output rendered as styled spans instead of raw escape sequences", () => {
		show({ result: "\u001b[31mred\u001b[0m plain" });
		expect(container.textContent).toBe("Ran commandbun testred plain");
		expect(container.querySelector("pre span")?.textContent).toBe("red");
		expect(container.textContent).not.toContain("\u001b");
	});
});
