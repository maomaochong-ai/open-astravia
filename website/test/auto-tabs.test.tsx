// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * 生态图、知识库分段、常见问题三块离线内容都改成自动轮播：
 * 这里挂真实组件，按用户的路径断言「谁亮着」「点到哪一段就换哪一段」，
 * 再让最快的那个（生态图，2.4s 一拍）真的走完一拍，证明定时器接上了。
 *
 * 语言在导入组件前定成中文：`lang.ts` 在模块初始化时只读一次。
 */
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

type Home = typeof import("../src/pages/home");
let Ecosystem: Home["Ecosystem"];
let Knowledge: Home["Knowledge"];
let Faq: Home["Faq"];

beforeAll(async () => {
	document.documentElement.dataset.lang = "zh";
	({ Ecosystem, Knowledge, Faq } = await import("../src/pages/home"));
});

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

function mount(node: React.ReactElement) {
	act(() => {
		root.render(node);
	});
}

function click(target: HTMLElement) {
	act(() => {
		target.click();
	});
}

beforeEach(() => {
	host = document.createElement("div");
	document.body.appendChild(host);
	root = createRoot(host);
});

afterEach(() => {
	act(() => {
		root.unmount();
	});
	host.remove();
});

describe("技能与插件生态图", () => {
	it("同一时刻只有一个节点通电，连线跟着亮", () => {
		mount(<Ecosystem />);
		// 每条连线两层（常亮走线 + 跑动的火花），所以 path 是 6 × 2。
		expect(host.querySelectorAll(".orbit__links .orbit__wire")).toHaveLength(6);
		expect(host.querySelectorAll(".orbit__links .orbit__spark")).toHaveLength(6);
		expect(host.querySelectorAll(".hub-node.is-live")).toHaveLength(1);
		expect(host.querySelectorAll(".orbit__link.is-live")).toHaveLength(1);
	});

	it(
		"没有交互时自己换下一个节点",
		async () => {
			mount(<Ecosystem />);
			const before = host.querySelector(".hub-node.is-live")?.textContent;
			expect(before).toBeTruthy();
			await act(async () => {
				await new Promise((resolve) => setTimeout(resolve, 2900));
			});
			const after = host.querySelector(".hub-node.is-live")?.textContent;
			expect(after).toBeTruthy();
			expect(after).not.toBe(before);
			expect(host.querySelectorAll(".hub-node.is-live")).toHaveLength(1);
		},
		15000,
	);
});

describe("知识库的四个分段", () => {
	it("默认落在第一段，面板里是代码画的文件卡", () => {
		mount(<Knowledge />);
		const tabs = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
		expect(tabs).toHaveLength(4);
		expect(tabs[0].getAttribute("aria-selected")).toBe("true");
		expect(host.querySelector(".kb-tab__bar")).not.toBeNull();
		expect(host.querySelectorAll(".drop-tile")).toHaveLength(6);
		expect(host.querySelector(".drop-tile__ext")?.textContent).toBe("DOC");
	});

	it("点第四段就换成回答视图", () => {
		mount(<Knowledge />);
		const tabs = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
		click(tabs[3]);
		expect(tabs[3].getAttribute("aria-selected")).toBe("true");
		expect(host.querySelectorAll(".drop-tile")).toHaveLength(0);
		expect(host.querySelector(".kb-panel")).not.toBeNull();
	});
});

describe("常见问题", () => {
	it("默认展开第一问，会话区带着回答与依据", () => {
		mount(<Faq />);
		const rows = [...host.querySelectorAll<HTMLButtonElement>(".faq-q")];
		expect(rows).toHaveLength(5);
		expect(host.querySelectorAll(".faq-q.is-active")).toHaveLength(1);
		expect(host.querySelector(".faq-q__bar")).not.toBeNull();
		expect(host.querySelectorAll(".chat__typing i")).toHaveLength(3);
		expect(host.querySelector(".chat__srcs-label")?.textContent).toBe("依据");
	});

	it("点第三问就换问题、换回答", () => {
		mount(<Faq />);
		const rows = [...host.querySelectorAll<HTMLButtonElement>(".faq-q")];
		const first = host.querySelector(".chat__q")?.textContent;
		click(rows[2]);
		expect(rows[2].getAttribute("aria-selected")).toBe("true");
		expect(host.querySelectorAll(".faq-q.is-active")).toHaveLength(1);
		expect(host.querySelector(".chat__q")?.textContent).not.toBe(first);
	});
});
