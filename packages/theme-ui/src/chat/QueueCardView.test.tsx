// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueueCardView, type QueueCardViewLabels } from "./QueueCardView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LABELS: QueueCardViewLabels = {
	empty: "empty",
	sendNow: "send-now",
	edit: "edit",
	delete: "delete",
	guide: "guide",
};

let container: HTMLDivElement;
let root: Root;

function mount(items: Parameters<typeof QueueCardView>[0]["items"]) {
	root.render(
		<QueueCardView
			items={items}
			labels={LABELS}
			onReorder={() => undefined}
			onSendNow={() => undefined}
			onRemove={() => undefined}
			onEdit={() => undefined}
			onGuide={() => undefined}
		/>,
	);
}

function buttonByLabel(label: string): HTMLButtonElement {
	const found = container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
	if (!found) throw new Error(`missing button ${label}`);
	return found;
}

describe("QueueCardView", () => {
	beforeEach(() => {
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => root.unmount());
		container.remove();
	});

	it("keeps edit and delete visible without hovering the row", () => {
		// 这两个操作原先只在 hover 时显形，触屏与「找不到撤回按钮」的反馈都指向这里。
		act(() => mount([{ id: "q1", displayText: "first queued message" }]));

		for (const label of [LABELS.edit, LABELS.delete]) {
			const button = buttonByLabel(label);
			// 基类里有 hover 才显形的 `before:` 分隔线，但不是按钮本体透明度。
			expect(button.className.split(/\s+/)).not.toContain("opacity-0");
			expect(button.className).not.toContain("group-hover:opacity-100");
		}
	});

	it("puts the guide action immediately left of edit, and omits both on a compaction barrier", () => {
		// 引导是对「这条消息」的动作，必须贴着撤回，而不是另起一个工具栏按钮。
		act(() => mount([{ id: "q1", displayText: "first queued message" }]));

		const guide = buttonByLabel(LABELS.guide);
		expect(guide.nextElementSibling).toBe(buttonByLabel(LABELS.edit));

		act(() => mount([{ id: "c1", displayText: "compaction", kind: "context_compaction" }]));
		expect(container.querySelector(`button[aria-label="${LABELS.guide}"]`)).toBeNull();
		expect(container.querySelector(`button[aria-label="${LABELS.edit}"]`)).toBeNull();
	});

	it("hides guide behind a compaction barrier instead of leaving a button that does nothing", () => {
		// 屏障之后的条目被插进当前回合会绕过它建立的顺序，内核也会以 missing 回绝；
		// 所以引导与「立即发送」用同一道闸，宁可不出按钮。
		act(() => mount([{ id: "q1", displayText: "blocked", canSendNow: false }]));

		expect(container.querySelector(`button[aria-label="${LABELS.guide}"]`)).toBeNull();
	});

	it("keeps the three row actions on one spacing rhythm", () => {
		// 间距只由行容器的 gap 提供：三个图标按钮的盒模型类名必须一致，
		// 没有哪个自带 margin/padding 把自己推开。颜色属于各自语义，不比。
		act(() => mount([{ id: "q1", displayText: "first queued message" }]));

		const shells = [LABELS.guide, LABELS.edit, LABELS.delete].map((label) =>
			buttonByLabel(label)
				.className.split(/\s+/)
				.filter((token) => !token.startsWith("hover:"))
				.sort()
				.join(" "),
		);

		expect(new Set(shells).size).toBe(1);
		for (const shell of shells) {
			expect(shell).not.toMatch(/\b-?[mp][trblxy]?-/);
		}
	});

	it("renders one compact button group for every row action", () => {
		// 四个操作挤进同一颗按钮组：每行只占 24px 高的操作区，不再各占一个独立"热点"。
		act(() => mount([{ id: "q1", displayText: "first queued message" }]));

		const group = container.querySelector('[data-slot="button-group"]');
		expect(group).not.toBeNull();
		expect(group?.querySelectorAll('[data-slot="button-group-item"]')).toHaveLength(4);
		let row = group?.parentElement;
		while (row && !row.className.includes("py-0.5")) row = row.parentElement;
		expect(row?.className).toContain("py-0.5");
	});
});
