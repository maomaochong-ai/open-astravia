// @vitest-environment jsdom
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const layer = (id: string) => document.querySelector(`[data-stage-warmup="${id}"]`);
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

async function load() {
	vi.resetModules();
	return (await import("./StageWarmup")).StageWarmup;
}

beforeEach(() => {
	vi.useFakeTimers();
	vi.stubGlobal("requestIdleCallback", (run: () => void) => setTimeout(run, 0));
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe("StageWarmup", () => {
	it("空闲时画一遍舞台内容再撤掉，本次启动内再进设置页不重复画", async () => {
		const StageWarmup = await load();
		const first = render(<StageWarmup id="a">卡片</StageWarmup>);
		expect(layer("a")).toBeNull();

		await advance(550);
		expect(layer("a")?.textContent).toBe("卡片");
		expect(layer("a")?.getAttribute("aria-hidden")).toBe("true");
		await advance(450);
		expect(layer("a")).toBeNull();

		first.unmount();
		render(<StageWarmup id="a">卡片</StageWarmup>);
		await advance(3000);
		expect(layer("a")).toBeNull();
	});

	it("几个舞台排队，一次只画一个", async () => {
		const StageWarmup = await load();
		render(
			<>
				<StageWarmup id="a">甲</StageWarmup>
				<StageWarmup id="b">乙</StageWarmup>
			</>,
		);
		await advance(550);
		expect(layer("a")).not.toBeNull();
		expect(layer("b")).toBeNull();
		await advance(950);
		expect(layer("a")).toBeNull();
		expect(layer("b")).not.toBeNull();
	});

	it("还没轮到就离开设置页：不再画，也不挡住后面的", async () => {
		const StageWarmup = await load();
		render(<StageWarmup id="a">甲</StageWarmup>).unmount();
		render(<StageWarmup id="b">乙</StageWarmup>);
		await advance(550);
		expect(layer("a")).toBeNull();
		expect(layer("b")).not.toBeNull();
	});
});
