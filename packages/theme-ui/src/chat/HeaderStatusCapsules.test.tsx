// @vitest-environment jsdom

import { act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BackgroundTasksBadgeView } from "./BackgroundTasksBadgeView";
import { SandboxGrantsBadgeView } from "./SandboxGrantsBadgeView";

describe("Header status capsules height alignment", () => {
	let host: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);
	});

	afterEach(() => {
		act(() => root.unmount());
		host.remove();
	});

	it("matches the 32px (h-8) height of the header action ButtonGroup on both status capsules", () => {
		const containerRef = createRef<HTMLDivElement>();

		act(() =>
			root.render(
				<div>
					<BackgroundTasksBadgeView runningCount={2} title="2 running" onClick={vi.fn()} />
					<SandboxGrantsBadgeView
						count={1}
						open={false}
						grants={[]}
						labels={{ tooltip: "1 grant", title: "Grants", revokeAll: "Revoke all", revoke: "Revoke" }}
						containerRef={containerRef}
						onToggle={vi.fn()}
						onRevokeAll={vi.fn()}
						onRevoke={vi.fn()}
					/>
				</div>,
			),
		);

		const buttons = [...host.querySelectorAll<HTMLButtonElement>("button")];
		expect(buttons).toHaveLength(2);
		for (const button of buttons) {
			expect(button.className).toContain("h-8");
			expect(button.className).not.toContain("h-7");
		}
	});
});
