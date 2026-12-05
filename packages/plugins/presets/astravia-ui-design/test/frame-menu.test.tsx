/**
 * 画框菜单：hero 项（「让 Astravia 去做」）排在最上面，且不传浮层挂载点也能用。
 *
 * hero 项是把追问从选框角搬进菜单的那一条。它必须单独占一行、带说明文字——菜单里
 * 其余项只有图标和标签，混在一起就认不出哪条是主操作。
 */
import { expect, it, vi } from "vitest";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

import { act } from "react";
import { createRoot } from "react-dom/client";
import { FrameMenu } from "../src/canvas/FrameMenu";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function renderMenu(items: Parameters<typeof FrameMenu>[0]["items"]): { host: HTMLElement; cleanup: () => void } {
	const host = document.createElement("div");
	document.body.appendChild(host);
	const root = createRoot(host);
	act(() => {
		root.render(<FrameMenu items={items} />);
	});
	return {
		host,
		cleanup: () => {
			act(() => root.unmount());
			host.remove();
		},
	};
}

it("hero 项排在第一，带说明文字，点击走它自己的回调", () => {
	const onAsk = vi.fn();
	const { host, cleanup } = renderMenu([
		{ key: "ask", variant: "hero", icon: <span />, label: "ask-label", caption: "ask-caption", onSelect: onAsk },
		{ key: "size", icon: <span />, label: "size-label", onSelect: () => {} },
	]);

	const buttons = host.querySelectorAll("button");
	expect(buttons.length).toBe(2);
	expect(buttons[0]?.textContent).toContain("ask-label");
	expect(buttons[0]?.textContent).toContain("ask-caption");
	// 普通项没有说明文字。
	expect(buttons[1]?.textContent).not.toContain("ask-caption");

	act(() => buttons[0]?.click());
	expect(onAsk).toHaveBeenCalledTimes(1);

	cleanup();
});

it("没有浮层挂载点回调时照常渲染", () => {
	const { host, cleanup } = renderMenu([
		{ key: "size", icon: <span />, label: "size-label", onSelect: () => {} },
	]);

	expect(host.querySelector("button")?.textContent).toContain("size-label");
	cleanup();
});
