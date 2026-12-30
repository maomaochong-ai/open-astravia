// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setStreamingMotionOverride } from "../shared/streaming-motion";
import { SegmentShell } from "./MessageBlockSegmentsView";
import { ProgressGroup } from "./ProgressGroupView";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

interface Step {
	readonly name: string;
	readonly status: "pending" | "success";
}

let root: Root;
let host: HTMLElement;
let played: Array<{ element: Element; animation: { onfinish: (() => void) | null } }>;

function show(title: string, steps: readonly Step[], { expanded = true, done = false } = {}): void {
	act(() =>
		root.render(
			<ProgressGroup.Root blockCount={steps.length} done={done} expanded={expanded} onToggle={() => {}}>
				<ProgressGroup.Trigger>
					<ProgressGroup.Status />
					<ProgressGroup.Title>{title}</ProgressGroup.Title>
				</ProgressGroup.Trigger>
				<ProgressGroup.Content>
					{steps.map((step) => (
						<ProgressGroup.RowRoot key={step.name}>
							<ProgressGroup.RowFrame data-step={step.name}>
								<ProgressGroup.RowStatus status={step.status} />
								<ProgressGroup.RowText>{step.name}</ProgressGroup.RowText>
							</ProgressGroup.RowFrame>
						</ProgressGroup.RowRoot>
					))}
				</ProgressGroup.Content>
			</ProgressGroup.Root>,
		),
	);
}

const row = (name: string) => host.querySelector(`[data-step="${name}"]`);
const title = () => host.querySelector("button")?.textContent;

beforeEach(() => {
	played = [];
	// jsdom 没有 Web Animations：记下播了什么，由测试决定何时结束。
	Object.defineProperty(Element.prototype, "animate", {
		configurable: true,
		value(this: Element) {
			const animation = { onfinish: null, cancel: vi.fn() };
			played.push({ element: this, animation });
			return animation;
		},
	});
	host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
});

afterEach(() => {
	act(() => root.unmount());
	host.remove();
	setStreamingMotionOverride(null);
	Reflect.deleteProperty(Element.prototype, "animate");
});

describe("运行中的工具组", () => {
	it("展开着看它逐步执行：新行撑开入场，已有的行不重播，完成的图标有过渡，标题换字后只留新标题", () => {
		show("读取 a.ts", [{ name: "a", status: "pending" }]);
		expect(row("a")?.classList.contains("streaming-enter")).toBe(false);

		show("读取 b.ts", [
			{ name: "a", status: "success" },
			{ name: "b", status: "pending" },
		]);
		expect(row("a")?.classList.contains("streaming-enter")).toBe(false);
		expect(row("b")?.classList.contains("streaming-enter")).toBe(true);
		expect(played.some(({ element }) => row("a")?.contains(element))).toBe(true);

		// 换字期间旧标题只是残影，不进无障碍树；播完即清掉。
		expect(host.querySelector("button [aria-hidden]")?.textContent).toBe("读取 a.ts");
		act(() => {
			for (const { animation } of played) animation.onfinish?.();
		});
		expect(title()).toBe("读取 b.ts");
	});

	it("标题连续刷新（思考内容）时直接换字，不逐次滚动", () => {
		show("思考：先", []);
		show("思考：先看", []);
		const before = played.length;
		show("思考：先看看", []);
		expect(played.length).toBe(before);
		expect(title()).toBe("思考：先看看");
	});

	it("classic 动效下不播任何过渡", () => {
		setStreamingMotionOverride("classic");
		show("读取 a.ts", [{ name: "a", status: "pending" }]);
		show("读取 b.ts", [
			{ name: "a", status: "success" },
			{ name: "b", status: "pending" },
		]);
		expect(row("b")?.classList.contains("streaming-enter")).toBe(false);
		expect(played).toHaveLength(0);
		expect(title()).toBe("读取 b.ts");
	});
});

describe("吸顶的标题行", () => {
	const group = (expanded: boolean, onToggle: (trigger: HTMLElement) => void) =>
		act(() =>
			root.render(
				<ProgressGroup.Root blockCount={1} done expanded={expanded} onToggle={onToggle}>
					<ProgressGroup.Frame data-frame="">
						<ProgressGroup.StickyHeader>
							<ProgressGroup.Trigger>工作过程</ProgressGroup.Trigger>
						</ProgressGroup.StickyHeader>
						<ProgressGroup.Content>
							<span data-step="a" />
						</ProgressGroup.Content>
					</ProgressGroup.Frame>
				</ProgressGroup.Root>,
			),
		);
	const header = () => host.querySelector<HTMLElement>("[data-progress-group-sticky]");
	const placeFrameAt = (top: number) => {
		const frame = host.querySelector<HTMLElement>("[data-frame]");
		if (frame) frame.getBoundingClientRect = () => new DOMRect(0, top, 100, 1000);
	};
	const closedAtOnce = () => row("a")?.closest(".hidden") !== null;

	it("只在展开时吸顶", () => {
		group(false, () => {});
		expect(header()?.dataset.progressGroupSticky).toBe("off");
		expect(header()?.querySelector("[data-progress-group-surface]")).toBeNull();
		group(true, () => {});
		expect(header()?.dataset.progressGroupSticky).toBe("on");
		// 玻璃胶囊只是外观：不能多出一个可聚焦、可朗读的按钮。
		const surface = header()?.querySelector<HTMLButtonElement>("[data-progress-group-surface]");
		expect(surface?.getAttribute("aria-hidden")).toBe("true");
		expect(surface?.tabIndex).toBe(-1);
	});

	it.each([
		["吸住时收起，步骤当次就让出高度", -800, true],
		["没吸住时收起，仍播高度动画", 0, false],
	])("%s", (_name, frameTop, atOnce) => {
		// 宿主靠交回来的这一行在高度变化时保持它不动。
		let pressed: HTMLElement | null = null;
		const onToggle = (trigger: HTMLElement) => {
			pressed = trigger;
			group(false, onToggle);
		};
		group(true, onToggle);
		placeFrameAt(frameTop);
		act(() => host.querySelector("button")?.click());
		expect(pressed).toBe(host.querySelector("button"));
		expect(host.querySelector("button")?.getAttribute("aria-expanded")).toBe("false");
		expect(closedAtOnce()).toBe(atOnce);
	});
});

describe("SegmentShell", () => {
	it("入场只在挂载时决定，之后切换不重挂内容", () => {
		act(() => root.render(<SegmentShell animateIn>text</SegmentShell>));
		const shell = host.firstElementChild;
		expect(shell?.classList.contains("streaming-enter")).toBe(true);
		act(() => root.render(<SegmentShell>text</SegmentShell>));
		expect(host.firstElementChild).toBe(shell);
	});

	it("历史内容不播入场", () => {
		act(() => root.render(<SegmentShell>text</SegmentShell>));
		expect(host.querySelector(".streaming-enter")).toBeNull();
	});
});
