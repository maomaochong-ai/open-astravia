// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, test } from "vitest";
import { ButtonGroup, ButtonGroupItem } from "./button-group";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
	document.body.replaceChildren();
});

/**
 * `ghost` 变体存在的唯一理由：常驻在纯色窗口 chrome 上的按钮组不该有一块半透明底。
 * 这两条断言就是它的合同——容器不画底，项仍能在悬停 / 选中时给反馈。
 */
async function renderGroup(variant?: "glass" | "ghost"): Promise<HTMLElement> {
	const app = document.createElement("div");
	document.body.append(app);
	const root = createRoot(app);

	await act(async () => {
		root.render(
			<ButtonGroup variant={variant} blur={false}>
				<ButtonGroupItem aria-label="one" icon={<span />} />
			</ButtonGroup>,
		);
	});

	return app.querySelector("[data-slot='button-group']") as HTMLElement;
}

describe("按钮组变体", () => {
	test("默认玻璃：容器有半透明底", async () => {
		expect((await renderGroup()).className).toContain("bg-foreground/[0.06]");
	});

	test("幽灵：容器不画底，项保留悬停与选中反馈", async () => {
		const group = await renderGroup("ghost");
		expect(group.className).not.toContain("bg-foreground/[0.06]");

		const item = group.querySelector("[data-slot='button-group-item']") as HTMLElement;
		expect(item.className).toContain("hover:bg-foreground/[0.07]");
		expect(item.className).toContain("data-[active]:bg-foreground/[0.1]");
	});
});
