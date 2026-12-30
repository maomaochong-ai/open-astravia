// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

// motion 在加载时就取走 requestAnimationFrame，要赶在它之前换掉：动画帧一直不来，退场动画也就永远不会结束。
vi.hoisted(() => {
	globalThis.requestAnimationFrame = () => 0;
});

import { SplashPanel } from "./SplashPanel";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("never leaves its full-window overlay behind when the exit animation does not finish", async () => {
	const root = createRoot(document.body.appendChild(document.createElement("div")));
	const show = (open: boolean) =>
		act(async () =>
			root.render(
				<SplashPanel open={open} onClose={() => {}} label="Panel">
					content
				</SplashPanel>,
			),
		);
	const overlay = () => document.querySelector('[data-slot="splash-overlay"]');

	await show(true);
	expect(overlay()).not.toBeNull();
	await show(false);
	await act(() => new Promise((resolve) => setTimeout(resolve, 600)));
	expect(overlay()).toBeNull();

	// 之后还能正常再打开。
	await show(true);
	expect(document.querySelector('[role="dialog"]')?.textContent).toBe("content");
	await act(async () => root.unmount());
});
