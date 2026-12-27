// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SandboxGrantsBadgeView, type SandboxGrantViewItem } from "./SandboxGrantsBadgeView";

// 气泡与舞台定位靠 ResizeObserver，jsdom 没有，给个不触发的空实现。
globalThis.ResizeObserver ??= class {
	observe(): void {}
	unobserve(): void {}
	disconnect(): void {}
};

const GRANT: SandboxGrantViewItem = {
	id: "runtime-a:grant-1",
	capabilityLabel: "Write",
	toolName: "shell",
	grantRoot: "/workspace/out",
	firstTarget: "shell-command --write /workspace/out",
	relativeTime: "1 minute ago",
	absoluteTime: "2026-12-21 12:00:00",
};

const LABELS = {
	tooltip: "Session sandbox grants",
	title: "Session sandbox grants",
	revokeAll: "Revoke all",
	revoke: "Revoke",
	close: "Close",
	scope: "Scope",
	firstTarget: "First triggered by",
	grantedAt: "Granted at",
	stageDescription: "Grant details",
};

describe("SandboxGrantsBadgeView", () => {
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
		document.body.replaceChildren();
	});

	it("shows grants in a tooltip-style bubble at 90% opacity and revokes the chosen grant", () => {
		const revoked: string[] = [];
		act(() =>
			root.render(
				<SandboxGrantsBadgeView
					count={1}
					open
					grants={[GRANT]}
					labels={LABELS}
					onOpenChange={() => {}}
					onRevokeAll={() => {}}
					onRevoke={(grantId) => revoked.push(grantId)}
				/>,
			),
		);

		const bubble = document.querySelector<HTMLElement>("[data-slot=popover-bubble]");
		expect(bubble?.textContent).toContain("Session sandbox grants");
		expect(bubble?.textContent).toContain("/workspace/out");
		expect(
			document.querySelector<HTMLElement>("[data-slot=bubble-surface]")?.style.getPropertyValue("--bubble-surface-mix"),
		).toBe("90%");

		const revokeButton = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
			(button) => button.textContent === "Revoke",
		);
		act(() => revokeButton?.click());
		expect(revoked).toEqual([GRANT.id]);
	});

	it("asks to open when the badge is clicked", () => {
		const openChanges: boolean[] = [];
		act(() =>
			root.render(
				<SandboxGrantsBadgeView
					count={1}
					open={false}
					grants={[GRANT]}
					labels={LABELS}
					onOpenChange={(next) => openChanges.push(next)}
					onRevokeAll={() => {}}
					onRevoke={() => {}}
				/>,
			),
		);

		expect(document.querySelector("[data-slot=popover-bubble]")).toBeNull();
		act(() => host.querySelector<HTMLButtonElement>("button")?.click());
		expect(openChanges).toEqual([true]);
	});

	it("opens the detail stage when a grant item is clicked and revokes from the stage", () => {
		const openChanges: boolean[] = [];
		const revoked: string[] = [];
		act(() =>
			root.render(
				<SandboxGrantsBadgeView
					count={1}
					open
					grants={[GRANT]}
					labels={LABELS}
					onOpenChange={(next) => openChanges.push(next)}
					onRevokeAll={() => {}}
					onRevoke={(grantId) => revoked.push(grantId)}
				/>,
			),
		);

		const itemButton = [...document.querySelectorAll<HTMLButtonElement>("button")].find((button) =>
			button.textContent?.includes("/workspace/out"),
		);
		act(() => itemButton?.click());

		expect(openChanges[0]).toBe(false);
		const stage = document.querySelector<HTMLElement>("[data-slot=dialog-stage]");
		expect(stage?.textContent).toContain("First triggered by");
		expect(stage?.textContent).toContain("shell-command --write /workspace/out");
		expect(stage?.textContent).toContain("2026-12-21 12:00:00");

		const stageRevoke = [...stage!.querySelectorAll<HTMLButtonElement>("button")].find(
			(button) => button.textContent === "Revoke",
		);
		expect(stageRevoke?.dataset.variant).toBe("primary");
		act(() => stageRevoke?.click());
		expect(revoked).toEqual([GRANT.id]);
		expect(document.querySelector("[data-slot=dialog-stage]")).toBeNull();
	});
});
