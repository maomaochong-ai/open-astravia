// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SandboxPermissionCard, type SandboxPermissionCardLabels } from "./SandboxPermissionCard";

const LABELS: SandboxPermissionCardLabels = { deny: "Deny", allow: "Allow once", allowSession: "Don't ask again this session" };

describe("SandboxPermissionCard", () => {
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

	it("renders the request with Astravia buttons and routes every action", () => {
		const calls: string[] = [];
		act(() =>
			root.render(
				<SandboxPermissionCard
					labels={LABELS}
					request={{
						title: "Let this command use the network?",
						message: "Reason: install dependencies",
						onCancel: () => calls.push("deny"),
						onConfirm: () => calls.push("allow"),
						onAllowSession: () => calls.push("allow-session"),
					}}
				/>,
			),
		);

		expect(host.textContent).toContain("Let this command use the network?");
		expect(host.textContent).toContain("Reason: install dependencies");

		const buttons = [...host.querySelectorAll<HTMLButtonElement>("button")];
		expect(buttons.map((button) => button.dataset.variant)).toEqual(["ghost", "outline", "default"]);
		for (const button of buttons) act(() => button.click());
		expect(calls).toEqual(["deny", "allow-session", "allow"]);
	});

	it("hides the session-wide action for sensitive requests", () => {
		act(() =>
			root.render(
				<SandboxPermissionCard
					labels={LABELS}
					request={{
						title: "Allow this command without the sandbox?",
						message: "it can only be allowed once",
						sensitive: true,
						onCancel: () => {},
						onConfirm: () => {},
						onAllowSession: () => {},
					}}
				/>,
			),
		);

		expect([...host.querySelectorAll<HTMLButtonElement>("button")].map((button) => button.textContent)).toEqual([
			"Deny",
			"Allow once",
		]);
	});
});
