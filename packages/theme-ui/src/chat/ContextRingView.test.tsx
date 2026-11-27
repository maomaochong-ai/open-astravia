// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, test } from "vitest";
import { ContextRingView } from "./ContextRingView";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Radix 的定位依赖 floating-ui 的 autoUpdate，happy-dom 没有 ResizeObserver。
if (typeof globalThis.ResizeObserver === "undefined") {
	class NoopResizeObserver {
		observe(): void {}
		unobserve(): void {}
		disconnect(): void {}
	}
	Object.assign(globalThis, { ResizeObserver: NoopResizeObserver });
}

afterEach(() => {
	document.body.replaceChildren();
});

/**
 * 用量环贴在输入栏右端，圈内绝对定位的提示会被输入栏圆角裁掉、也压不过右邻的活动面板。
 * 两条断言分别钉住「提示不在圈里」和「轨道换成看得见的灰」。
 */
async function renderRing(tooltip = "上下文 42%"): Promise<{ host: HTMLElement; unmount: () => Promise<void> }> {
	const app = document.createElement("div");
	document.body.append(app);
	const root = createRoot(app);
	await act(async () => {
		root.render(<ContextRingView percent={42} offset={10} color="var(--primary)" isCompacting={false} tooltip={tooltip} />);
	});
	return {
		host: app,
		unmount: async () => {
			await act(async () => root.unmount());
		},
	};
}

describe("上下文用量环", () => {
	test("轨道用 muted-foreground，而不是与表面几乎同色的 secondary", async () => {
		const { host, unmount } = await renderRing();
		const track = host.querySelector("circle") as SVGCircleElement;

		expect(track.getAttribute("stroke")).toContain("--muted-foreground");
		expect(track.getAttribute("stroke")).not.toContain("--secondary");
		expect(track.getAttribute("opacity")).toBe("0.35");

		await unmount();
	});

	test("提示不再画在圆圈内部", async () => {
		const { host, unmount } = await renderRing();
		const ring = host.querySelector("[data-context-ring]") as HTMLElement;

		// 圈内不再有绝对定位的提示层：文案要么还没渲染，要么挂在 body 上（Portal）。
		expect(ring.textContent).toBe("");
		expect(ring.querySelector("[data-slot='tooltip-content']")).toBeNull();

		await unmount();
	});
});
