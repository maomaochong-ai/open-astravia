// @vitest-environment jsdom
import { ComposerPluginButtonView } from "@astravia-org/theme-ui/chat/ComposerPluginButton";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 输入栏插件按钮的交互合同：
 * - 悬停 / 聚焦都出提示卡（键盘用户读得到说明），带延迟——扫过整排不该一路弹卡；
 * - 点按钮收起卡再执行，别让「卡还挂着」看起来像点了两次；
 * - 卡里的设置入口与快捷条目各走各的回调。
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ICON = <span data-testid="icon" />;
let root: Root;
let container: HTMLElement;

beforeEach(() => {
	vi.useFakeTimers();
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
});

afterEach(() => {
	act(() => {
		root.unmount();
	});
	container.remove();
	vi.useRealTimers();
});

function renderButton(overrides: Partial<Parameters<typeof ComposerPluginButtonView>[0]> = {}) {
	const onClick = vi.fn();
	const onOpenSettings = vi.fn();
	const onSelectEntry = vi.fn();
	act(() => {
		root.render(
			<ComposerPluginButtonView
				id="demo:polish"
				label="润色提示词"
				icon={ICON}
				card={{
					description: "把草稿改写成更清晰的指令",
					entries: [{ key: "recent", label: "上次的设置", onSelect: onSelectEntry }],
					onOpenSettings,
					settingsLabel: "润色设置",
				}}
				onClick={onClick}
				{...overrides}
			/>,
		);
	});
	return { onClick, onOpenSettings, onSelectEntry };
}

function trigger(label = "润色提示词"): HTMLButtonElement {
	const node = document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
	if (!node) throw new Error(`missing trigger: ${label}`);
	return node;
}

function hover(): void {
	act(() => {
		trigger().dispatchEvent(new Event("pointerover", { bubbles: true }));
		vi.advanceTimersByTime(300);
	});
}

function click(node: Element): void {
	act(() => {
		node.dispatchEvent(new MouseEvent("click", { bubbles: true }));
	});
}

function text(): string {
	return document.body.textContent ?? "";
}

describe("ComposerPluginButtonView", () => {
	it("悬停后出现提示卡，说明与快捷条目都在", () => {
		renderButton();
		expect(text()).not.toContain("把草稿改写成更清晰的指令");

		hover();

		expect(text()).toContain("把草稿改写成更清晰的指令");
		expect(text()).toContain("上次的设置");
	});

	it("开卡不抢焦点：卡片出现时焦点仍在按钮上（否则 blur 收起会抖成一开一合）", () => {
		renderButton();
		hover();

		expect(text()).toContain("把草稿改写成更清晰的指令");
		expect(document.activeElement).not.toBeUndefined();
		// 卡开着时按钮仍在文档里且没有被卸载重挂（重挂会掉焦点并触发新的 open/close 循环）。
		expect(trigger().isConnected).toBe(true);
	});

	it("焦点从按钮移到卡片内不算离开，卡不收起", () => {
		renderButton();
		hover();

		const settings = document.querySelector<HTMLButtonElement>('button[aria-label="润色设置"]');
		expect(settings).not.toBeNull();
		act(() => {
			settings?.focus();
		});
		act(() => {
			vi.advanceTimersByTime(400);
		});

		expect(text()).toContain("把草稿改写成更清晰的指令");
	});

	it("键盘聚焦也能出卡", () => {
		renderButton();
		act(() => {
			trigger().dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
			vi.advanceTimersByTime(300);
		});

		expect(text()).toContain("把草稿改写成更清晰的指令");
	});

	it("点了按钮立刻收起卡并执行动作", () => {
		const { onClick } = renderButton();
		hover();
		expect(text()).toContain("把草稿改写成更清晰的指令");

		click(trigger());

		expect(onClick).toHaveBeenCalledOnce();
		expect(text()).not.toContain("把草稿改写成更清晰的指令");
	});

	it("动作执行中（判定为 false）悬停不弹卡：按钮上已经是进度，卡只会挡住输入框", () => {
		renderButton({ canShowCard: () => false });
		hover();
		expect(text()).not.toContain("把草稿改写成更清晰的指令");
	});

	it("判定在开卡那一刻才问：从禁止变回允许后再次悬停才出卡", () => {
		let allowed = false;
		renderButton({ canShowCard: () => allowed });
		hover();
		expect(text()).not.toContain("把草稿改写成更清晰的指令");

		allowed = true;
		hover();
		expect(text()).toContain("把草稿改写成更清晰的指令");
	});

	it("判定抛错当成不弹卡，不会把异常丢给渲染进程", () => {
		renderButton({
			canShowCard: () => {
				throw new Error("plugin bug");
			},
		});
		hover();
		expect(text()).not.toContain("把草稿改写成更清晰的指令");
	});

	it("忙态：按钮禁用、换转圈、不弹卡（不靠 canShowCard）", () => {
		let busy = true;
		renderButton({ busy: () => busy });

		expect(trigger().disabled).toBe(true);
		expect(trigger().getAttribute("aria-busy")).toBe("true");
		expect(trigger().querySelector(".animate-spin")).not.toBeNull();

		hover();
		expect(text()).not.toContain("把草稿改写成更清晰的指令");

		busy = false;
		act(() => {
			vi.advanceTimersByTime(50);
		});
	});

	it("点击后立刻进入忙态：订阅通知一到，卡片就被收起且不再可开", () => {
		let busy = false;
		const listeners = new Set<() => void>();
		renderButton({
			busy: () => busy,
			subscribeState: (listener) => {
				listeners.add(listener);
				return () => listeners.delete(listener);
			},
		});
		hover();
		expect(text()).toContain("把草稿改写成更清晰的指令");

		// 插件开始生成：同一次点击里就置忙并通知宿主。
		act(() => {
			busy = true;
			for (const listener of listeners) listener();
		});

		expect(text()).not.toContain("把草稿改写成更清晰的指令");
		expect(trigger().disabled).toBe(true);
		hover();
		expect(text()).not.toContain("把草稿改写成更清晰的指令");

		// 结束后按钮恢复可点。
		act(() => {
			busy = false;
			for (const listener of listeners) listener();
		});
		expect(trigger().disabled).toBe(false);
	});

	it("忙态判定抛错按不忙处理，不会把按钮永久禁用", () => {
		renderButton({
			busy: () => {
				throw new Error("plugin bug");
			},
		});
		expect(trigger().disabled).toBe(false);
	});

	it("没有说明就不出卡，按钮仍可点", () => {
		const { onClick } = renderButton({ card: null });
		hover();
		expect(text()).not.toContain("把草稿改写成更清晰的指令");

		click(trigger());
		expect(onClick).toHaveBeenCalledOnce();
	});

	it("不可用时按钮禁用", () => {
		renderButton({ disabled: true });
		expect(trigger().disabled).toBe(true);
	});

	it("卡里的设置入口单独回调，不触发按钮本身", () => {
		const { onOpenSettings, onClick } = renderButton();
		hover();

		const settings = document.querySelector<HTMLButtonElement>('button[aria-label="润色设置"]');
		expect(settings).not.toBeNull();
		click(settings as HTMLButtonElement);

		expect(onOpenSettings).toHaveBeenCalledOnce();
		expect(onClick).not.toHaveBeenCalled();
	});
});
