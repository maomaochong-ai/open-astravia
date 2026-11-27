// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, test } from "vitest";
import { ContextRingView } from "./ContextRingView";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
	document.body.replaceChildren();
});

/**
 * 用量环的空着那段（轨道）是「还剩多少」的唯一视觉依据。
 * 用 --secondary 铺 50% 在多数主题里等于没画；这条断言钉住它换成看得见的文字级灰。
 */
describe("上下文用量环", () => {
	test("轨道用 muted-foreground，而不是与表面几乎同色的 secondary", async () => {
		const app = document.createElement("div");
		document.body.append(app);
		const root = createRoot(app);

		await act(async () => {
			root.render(<ContextRingView percent={42} />);
		});

		const circles = [...app.querySelectorAll("circle")];
		expect(circles.length).toBeGreaterThan(0);
		const track = circles[0];
		expect(track.getAttribute("stroke")).toContain("--muted-foreground");
		expect(track.getAttribute("stroke")).not.toContain("--secondary");
		expect(track.getAttribute("opacity")).toBe("0.35");

		await act(async () => root.unmount());
	});
});
