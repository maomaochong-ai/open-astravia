// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { createTailStage, measureExtent } from "./tail-stage";

function feed(lastRow: string): HTMLElement {
	const scroller = document.createElement("div");
	scroller.innerHTML = `<div>
		<div data-message-feed-layout-part="list">
			<div><div id="old" data-tail-content></div><p id="old-actions"></p></div>
			<div>${lastRow}</div>
		</div>
		<div><div id="footer" data-message-feed-part="footer"></div></div>
	</div>`;
	document.body.append(scroller);
	for (const content of scroller.querySelectorAll("[data-tail-content]")) {
		Object.defineProperty(content, "offsetHeight", { value: 200 });
	}
	return scroller;
}

const REPLY = `<header id="header"></header><div><div id="content" data-tail-content></div></div><p id="label"></p>`;
const style = (id: string) => (document.getElementById(id) as HTMLElement).style;

afterEach(() => {
	document.body.replaceChildren();
	delete document.documentElement.dataset.platform;
});

describe("createTailStage", () => {
	it("lifts everything after the growing reply by exactly the part it hides", () => {
		const scroller = feed(REPLY);
		createTailStage().apply(scroller, 22);
		expect(style("content").clipPath).toContain("22px");
		expect(style("label").transform).toBe("translateY(-22px)");
		expect(style("footer").transform).toBe("translateY(-22px)");
		expect(style("header").transform).toBe("");
		expect(style("old").clipPath).toBe("");
		expect(style("old-actions").transform).toBe("");
	});

	it("keeps the label on the same pixel while line heights add fractions", () => {
		const scroller = feed(REPLY);
		const label = document.getElementById("label") as HTMLElement;
		const shift = () => Number(/translateY\((.*)px\)/.exec(label.style.transform)?.[1] ?? 0);
		let layoutTop = 0;
		label.getBoundingClientRect = () => ({ top: layoutTop + shift() }) as DOMRect;
		const stage = createTailStage();
		const painted: number[] = [];
		// 标签应停在 500.5（正好在取整边界上），排版位置随每行 22.4px 变化，并带浏览器量出的微小误差。
		for (const [index, noise] of [0, 0.02, -0.02, 0.01, -0.01].entries()) {
			layoutTop = 500.5 + index * 22.4 + noise;
			stage.apply(scroller, layoutTop - 500.5 + (index === 0 ? 0.01 : -noise));
			expect(shift()).toBe(Math.round(shift()));
			painted.push(Math.round(layoutTop) + shift());
		}
		expect(new Set(painted).size).toBe(1);
	});

	it("never lifts further than the reply is tall", () => {
		const scroller = feed(REPLY);
		createTailStage().apply(scroller, 900);
		expect(style("label").transform).toBe("translateY(-200px)");
	});

	it("leaves a just-sent message and the footer alone", () => {
		const scroller = feed(`<p id="bubble"></p>`);
		createTailStage().apply(scroller, 30);
		expect(style("bubble").transform).toBe("");
		expect(style("footer").transform).toBe("");
	});

	it("releases everything once caught up or let go", () => {
		const scroller = feed(REPLY);
		const stage = createTailStage();
		stage.apply(scroller, 20);
		stage.apply(scroller, 0);
		expect(style("content").clipPath).toBe("");
		expect(style("label").transform).toBe("");
		stage.apply(scroller, 20);
		stage.clear();
		expect(style("footer").transform).toBe("");
	});
});

describe("measureExtent", () => {
	it("measures the last block, so growth counts before the feed fills a screen", () => {
		const scroller = feed(REPLY);
		const last = scroller.firstElementChild?.lastElementChild as HTMLElement;
		scroller.getBoundingClientRect = () => ({ top: 50 }) as DOMRect;
		last.getBoundingClientRect = () => ({ bottom: 210.4 }) as DOMRect;
		expect(measureExtent(scroller)).toBeCloseTo(160.4);
	});
});
