// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * 右侧面板是这一节的正文：五步必须各自渲染出真实客户端里的不同视图，
 * 而且「自动演示」要真的把画面推到下一步。这里挂载真实组件、按用户的方式点标签页，
 * 断言用户看到的文字与结构，而不是内部 state。
 *
 * 语言在导入组件前定成中文：`lang.ts` 在模块初始化时就读一次，
 * 不先写 `data-lang` 的话 jsdom 的 en-US 会让整块面板变成英文。
 */
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let Journey: typeof import("../src/pages/home-journey").Journey;

beforeAll(async () => {
	document.documentElement.dataset.lang = "zh";
	({ Journey } = await import("../src/pages/home-journey"));
});

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

function tabs(): HTMLButtonElement[] {
	return [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
}

function autoButton(): HTMLButtonElement {
	const found = host.querySelector<HTMLButtonElement>(".journey__auto");
	if (!found) throw new Error("面板缺少自动演示开关");
	return found;
}

function click(target: HTMLElement) {
	act(() => {
		target.click();
	});
}

/** 主区里是不是直接换上了这一套内页（外壳 .appwin 始终在） */
function bodyRoot(selector: string): boolean {
	return host.querySelector(`.appwin__body > ${selector}`) !== null;
}

beforeEach(() => {
	host = document.createElement("div");
	document.body.appendChild(host);
	root = createRoot(host);
	act(() => {
		root.render(<Journey />);
	});
});

afterEach(() => {
	act(() => {
		root.unmount();
	});
	host.remove();
});

describe("任务走查的右侧面板", () => {
	it("默认停在新会话页并开着自动演示", () => {
		expect(host.textContent).toContain("你好，毛毛虫");
		expect(host.querySelectorAll(".ns__files li")).toHaveLength(3);
		expect(autoButton().getAttribute("aria-pressed")).toBe("true");
		expect(autoButton().textContent).toContain("自动演示中");
	});

	it("点每一步都换出对应的应用视图，并停在手动模式", () => {
		const steps = tabs();
		expect(steps).toHaveLength(5);

		click(steps[1]);
		expect(host.querySelectorAll(".run__step")).toHaveLength(4);
		expect(host.textContent).toContain("工具调用");
		expect(bodyRoot(".run")).toBe(true);

		click(steps[2]);
		expect(host.textContent).toContain("小团队的项目工作台");
		expect(bodyRoot(".pv")).toBe(true);
		expect(host.querySelector(".ns__greet")).toBeNull();

		click(steps[3]);
		expect(host.querySelectorAll(".ff__row")).toHaveLength(4);
		expect(host.textContent).toContain("添加到知识库");
		expect(bodyRoot(".ff")).toBe(true);

		click(steps[4]);
		expect(host.querySelectorAll(".kbp__row")).toHaveLength(4);
		expect(host.textContent).toContain("加工中");
		expect(bodyRoot(".kbp")).toBe(true);
		// 每步的外壳相同、内页不同：知识库视图里不该再出现预览页的浏览器条
		expect(host.querySelector(".pv__bar")).toBeNull();

		expect(autoButton().getAttribute("aria-pressed")).toBe("false");
		expect(autoButton().textContent).toContain("已暂停");
	});

	it(
		"没有交互时自动推进到下一步",
		async () => {
			expect(host.querySelector(".ns__greet")).not.toBeNull();
			await act(async () => {
				await new Promise((resolve) => setTimeout(resolve, 5800));
			});
			expect(host.querySelector(".ns__greet")).toBeNull();
			expect(host.querySelectorAll(".run__step")).toHaveLength(4);
		},
		15000,
	);
});
