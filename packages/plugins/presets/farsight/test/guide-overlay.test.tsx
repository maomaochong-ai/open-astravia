// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { FarsightActivityStore, setFarsightActivityStore } from "../src/activity-store";
import { FarsightGuideOverlay } from "../src/guide-overlay";

afterEach(() => {
	cleanup();
	setFarsightActivityStore(null);
});

describe("FarsightGuideOverlay", () => {
	it("renders persisted guide annotations with grid positions and step numbers", () => {
		const store = new FarsightActivityStore();
		setFarsightActivityStore(store);
		store.beginExecution({ goal: "引导", mode: "guide", target: "own-window", steps: [] });
		store.upsertAnnotation({
			id: "s1",
			text: "点击发送",
			target: "#0",
			status: "done",
			guide: "point",
			point: { x: 500, y: 250 },
			stepNum: 1,
		});
		store.upsertAnnotation({
			id: "s2",
			text: "输入框",
			target: "#1",
			status: "done",
			guide: "box",
			box: { x: 100, y: 200, w: 300, h: 100 },
		});
		const { container } = render(<FarsightGuideOverlay />);
		const point = container.querySelector('[data-guide="point"]') as HTMLElement;
		expect(point).toBeTruthy();
		expect(point.style.left).toBe("50%");
		expect(point.style.top).toBe("25%");
		expect(point.textContent).toContain("1");
		expect(point.textContent).toContain("点击发送");
		const box = container.querySelector('[data-guide="box"]') as HTMLElement;
		expect(box.style.width).toBe("30%");
		expect(box.style.height).toBe("10%");
	});

	it("renders the persisted guide answer card and clears it with annotations", () => {
		const store = new FarsightActivityStore();
		setFarsightActivityStore(store);
		const view = render(<FarsightGuideOverlay />);
		act(() => {
			store.setAnswer("请先点击右上角的设置按钮。");
		});
		const card = view.container.querySelector('[data-guide="answer"]') as HTMLElement;
		expect(card).toBeTruthy();
		expect(card.textContent).toBe("请先点击右上角的设置按钮。");
		act(() => {
			store.clearAnnotations();
		});
		expect(view.container.querySelector("[data-farsight-guide-overlay]")).toBeNull();
	});

	it("does not draw dry-run targets for the frontmost app target", () => {
		const store = new FarsightActivityStore();
		setFarsightActivityStore(store);
		store.beginExecution({ goal: "跨应用删除", mode: "dry-run", target: "frontmost", steps: [] });
		store.updateExecution({
			steps: [
				{
					id: "s1",
					text: "点击「删除」",
					target: "#1",
					status: "confirm",
					guide: "target",
					box: { x: 0, y: 0, w: 100, h: 100 },
					round: 1,
				},
			],
		});
		const view = render(<FarsightGuideOverlay />);
		expect(view.container.querySelector("[data-farsight-guide-overlay]")).toBeNull();
	});

	it("highlights dry-run targets waiting for confirmation and hides after clear", () => {
		const store = new FarsightActivityStore();
		setFarsightActivityStore(store);
		const view = render(<FarsightGuideOverlay />);
		expect(container(view)).toBeNull();
		act(() => {
			store.beginExecution({ goal: "删除消息", mode: "dry-run", target: "own-window", steps: [] });
			store.updateExecution({
				steps: [
					{
						id: "s1",
						text: "点击「删除」",
						target: "#1",
						status: "confirm",
						guide: "target",
						box: { x: 200, y: 200, w: 100, h: 50 },
						round: 1,
					},
				],
			});
		});
		const target = view.container.querySelector('[data-guide="target"]') as HTMLElement;
		expect(target).toBeTruthy();
		expect(target.textContent).toContain("点击「删除」");
		expect(target.style.left).toBe("20%");
		expect(target.style.width).toBe("10%");
		act(() => {
			store.clearActive();
		});
		expect(view.container.querySelector("[data-farsight-guide-overlay]")).toBeNull();
	});
});

function container(view: ReturnType<typeof render>): Element | null {
	return view.container.querySelector("[data-farsight-guide-overlay]");
}
