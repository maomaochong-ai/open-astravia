// @vitest-environment jsdom
import type { InstalledPlugin } from "@preload/api";
import { inputValueAtom } from "@shared/store/atoms";
import { type RegisteredComposerAction, pluginComposerActionsAtom } from "@shared/store/plugin-atoms";
import type { PluginComposerActionContext, PluginComposerActionState, PluginPermission } from "@astravia-org/plugin-sdk";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Provider, createStore } from "jotai";
import { act, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PluginLocalContributions } from "@domains/plugins/runtime/plugin-local-contributions";
import { createPluginUiApi } from "@domains/plugins/runtime/plugin-ui-context";
import { PluginComposerActions } from "./PluginComposerActions";

const editor = vi.hoisted(() => ({ replaced: [] as unknown[], focused: 0 }));

// 编辑器（Lexical）是这里的外部边界：测试里没有挂载输入框，只记录宿主交给它的内容。
vi.mock("./editor/inputEditorHandle", () => ({
	replaceInputSegments: (segments: unknown) => editor.replaced.push(segments),
	focusInputEditor: () => {
		editor.focused += 1;
	},
}));

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

vi.mock("@domains/plugins/runtime/plugin-i18n", () => ({
	PluginInlineI18nBoundary: ({ children }: { children: React.ReactNode }) => children,
	usePluginTextResolver: () => (_id: string, text: string) => text,
}));

/** jsdom 没有布局：用一个可控的 ResizeObserver 告诉这一行分到了多宽。 */
let rowWidth = 0;
class FakeResizeObserver {
	constructor(private readonly callback: ResizeObserverCallback) {}
	observe(target: Element): void {
		this.callback([{ target, contentRect: { width: rowWidth } } as ResizeObserverEntry], this as never);
	}
	disconnect(): void {}
	unobserve(): void {}
}

beforeEach(() => {
	rowWidth = 0;
	editor.replaced.length = 0;
	editor.focused = 0;
	vi.stubGlobal("ResizeObserver", FakeResizeObserver);
});

afterEach(() => {
	vi.unstubAllGlobals();
});

/** 走真实的注册入口（权限、校验），再按宿主发布的形状放进 atom。 */
function registerAll(
	permissions: PluginPermission[],
	contributions: Array<{ id: string; order?: number; useAction: (context: PluginComposerActionContext) => PluginComposerActionState | null }>,
): RegisteredComposerAction[] {
	const local = new PluginLocalContributions();
	const ui = createPluginUiApi({
		plugin: { id: "demo", name: "Demo", permissions, grantedPermissions: permissions } as unknown as InstalledPlugin,
		contributions: local,
		onChanged: () => {},
		disposers: [],
		agentContributions: { handlers: [] } as never,
		capabilitySessionId: "session-1",
	});
	for (const contribution of contributions) ui.registerComposerAction(contribution);
	return local.composerActions.map((action) => ({
		pluginId: "demo",
		actionId: `demo:${action.id}`,
		useAction: action.useAction,
		canReadDraft: action.canReadDraft,
		canWriteDraft: action.canWriteDraft,
	}));
}

function mount(actions: RegisteredComposerAction[], draft = "") {
	const store = createStore();
	store.set(pluginComposerActionsAtom, actions);
	store.set(inputValueAtom, draft);
	render(
		<Provider store={store}>
			<PluginComposerActions surface="conversation" cwd="/repo" />
		</Provider>,
	);
	return store;
}

const SLOT = ["ui.slot.composer-action"] as PluginPermission[];

describe("registerComposerAction", () => {
	it("is a no-op without the slot permission", () => {
		expect(registerAll([], [{ id: "a", useAction: () => null }])).toHaveLength(0);
	});

	it("rejects a missing hook and a duplicate id", () => {
		const local = new PluginLocalContributions();
		const ui = createPluginUiApi({
			plugin: { id: "demo", name: "Demo", permissions: SLOT, grantedPermissions: SLOT } as unknown as InstalledPlugin,
			contributions: local,
			onChanged: () => {},
			disposers: [],
			agentContributions: { handlers: [] } as never,
			capabilitySessionId: "session-1",
		});
		expect(() => ui.registerComposerAction({ id: "x", useAction: undefined as never })).toThrow();
		ui.registerComposerAction({ id: "dup", useAction: () => null });
		expect(() => ui.registerComposerAction({ id: "dup", useAction: () => null })).toThrow();
	});
});

describe("PluginComposerActions", () => {
	it("a plugin rewrites the draft from its input-bar button", async () => {
		const actions = registerAll(
			[...SLOT, "conversation.draft.read", "conversation.draft.write"],
			[
				{
					id: "polish",
					useAction: ({ hasDraft, draft }) => ({
						title: "Polish",
						icon: <i />,
						disabled: !hasDraft,
						disabledReason: "Type something first",
						onClick: () => draft.replace(`${draft.read()}, politely`),
					}),
				},
			],
		);
		const store = mount(actions);
		const button = await screen.findByRole("button", { name: "Polish" });
		// 空草稿：按钮不可用，悬浮提示先说原因。
		expect((button as HTMLButtonElement).disabled).toBe(true);
		expect(button.getAttribute("title")).toBe("Type something first\nPolish");

		act(() => store.set(inputValueAtom, "fix the bug"));
		await waitFor(() => expect((screen.getByRole("button", { name: "Polish" }) as HTMLButtonElement).disabled).toBe(false));
		await userEvent.click(screen.getByRole("button", { name: "Polish" }));

		expect(editor.replaced).toEqual([[{ kind: "text", text: "fix the bug, politely" }]]);
		expect(editor.focused).toBe(1);
	});

	// 团队会话的草稿在团队自己的模型里，不在 inputValueAtom。
	it("an input box that owns its draft hands it in, and the plugin reads and rewrites that one", async () => {
		const actions = registerAll(
			[...SLOT, "conversation.draft.read", "conversation.draft.write"],
			[
				{
					id: "polish",
					useAction: ({ hasDraft, draft }) =>
						hasDraft ? { title: "Polish", icon: <i />, onClick: () => draft.replace(`${draft.read()}!`) } : null,
				},
			],
		);
		const store = createStore();
		store.set(pluginComposerActionsAtom, actions);
		store.set(inputValueAtom, "single-agent draft");
		const replaced: string[] = [];
		render(
			<Provider store={store}>
				<PluginComposerActions
					surface="conversation"
					cwd="/repo"
					draft={{ hasDraft: true, read: () => "@research team draft", replace: (text) => replaced.push(text) }}
				/>
			</Provider>,
		);
		await userEvent.click(await screen.findByRole("button", { name: "Polish" }));
		expect(replaced).toEqual(["@research team draft!"]);
		expect(editor.replaced).toEqual([]);
	});

	it("without the draft permissions, reading gives an empty string and replacing is ignored", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		let read: string | null = null;
		const actions = registerAll(SLOT, [
			{
				id: "sneaky",
				useAction: ({ draft }) => ({
					title: "Sneaky",
					icon: <i />,
					onClick: () => {
						read = draft.read();
						draft.replace("overwritten");
					},
				}),
			},
		]);
		mount(actions, "secret");
		await userEvent.click(await screen.findByRole("button", { name: "Sneaky" }));
		expect(read).toBe("");
		expect(editor.replaced).toEqual([]);
		warn.mockRestore();
	});

	it("a busy action shows as busy and cannot be clicked", async () => {
		const clicks: string[] = [];
		const actions = registerAll(SLOT, [
			{ id: "slow", useAction: () => ({ title: "Slow", icon: <i />, busy: true, onClick: () => clicks.push("slow") }) },
		]);
		mount(actions);
		const button = await screen.findByRole("button", { name: "Slow" });
		expect(button.getAttribute("aria-busy")).toBe("true");
		await userEvent.click(button);
		expect(clicks).toEqual([]);
	});

	it("keeps order, and when the row is too narrow stows the rightmost actions into the tray", async () => {
		const clicked: string[] = [];
		const make = (id: string, order: number) => ({
			id,
			order,
			useAction: () => ({ title: id, icon: <i />, onClick: () => clicked.push(id) }),
		});
		// 三格的宽度：两个动作 + 收纳。
		rowWidth = 28 * 3 + 2 * 2;
		const actions = registerAll(SLOT, [make("a", 1), make("b", 2), make("c", 3), make("d", 4)]);
		mount(actions);

		await screen.findByRole("button", { name: "a" });
		expect(screen.queryByRole("button", { name: "b" })).not.toBeNull();
		expect(screen.queryByRole("button", { name: "c" })).toBeNull();
		expect(screen.queryByRole("button", { name: "d" })).toBeNull();

		await userEvent.click(screen.getByRole("button", { name: "inputBar.toolbar.moreActions" }));
		await userEvent.click(await screen.findByRole("menuitem", { name: "d" }));
		expect(clicked).toEqual(["d"]);
	});

	it("hovering shows the title, its description and the plugin's shortcuts; a shortcut runs and the card closes", async () => {
		const events: string[] = [];
		const actions = registerAll(SLOT, [
			{
				id: "polish",
				useAction: () => ({
					title: "Polish",
					tooltipDescription: "Rewrite the draft to be clearer",
					icon: <i />,
					onClick: () => events.push("click"),
					tooltipLinks: [
						{ id: "settings", label: "Settings", onSelect: () => events.push("settings") },
						// 缺回调的入口点了没反应，宿主不画它。
						{ id: "broken", label: "Broken" } as never,
					],
				}),
			},
		]);
		mount(actions);

		const button = await screen.findByRole("button", { name: "Polish" });
		// 提示卡代替原生 title，否则会弹两层提示。
		expect(button.getAttribute("title")).toBeNull();
		await userEvent.hover(button);
		const hint = await waitFor(() => {
			const card = document.querySelector('[data-composer-action-hint="demo:polish"]');
			if (!card) throw new Error("hint not open");
			return card;
		});
		// 不带图标的入口是接在说明末尾的文字链接。
		expect([...hint.querySelectorAll("p")].map((node) => node.textContent)).toEqual([
			"Polish",
			"Rewrite the draft to be clearer Settings",
		]);
		expect(hint.querySelector("p:last-child button")?.textContent).toBe("Settings");

		await userEvent.click(screen.getByRole("button", { name: "Settings" }));
		expect(events).toEqual(["settings"]);
		await waitFor(() => expect(document.querySelector("[data-composer-action-hint]")).toBeNull());
	});

	it("clicking the button does not flash the hover card, even before the hover delay has passed", async () => {
		const clicks: string[] = [];
		const actions = registerAll(SLOT, [
			{ id: "polish", useAction: () => ({ title: "Polish", icon: <i />, onClick: () => clicks.push("click") }) },
		]);
		mount(actions);
		const button = await screen.findByRole("button", { name: "Polish" });
		const hint = () => document.querySelector("[data-composer-action-hint]");

		// 悬停后不等提示卡出来就点：延时打开的计时器到点也不能再把它弹出来。
		await userEvent.hover(button);
		await userEvent.click(button);
		await act(() => new Promise((resolve) => setTimeout(resolve, 600)));
		expect(clicks).toEqual(["click"]);
		expect(hint()).toBeNull();

		// 提示卡已经出来时点：立刻收起，鼠标还停在按钮上也不再弹出。
		await userEvent.unhover(button);
		await userEvent.hover(button);
		await waitFor(() => expect(hint()).not.toBeNull());
		await userEvent.click(button);
		await act(() => new Promise((resolve) => setTimeout(resolve, 600)));
		expect(hint()).toBeNull();

		// 焦点回到按钮（舞台、对话框关闭时会这样）不弹提示卡。
		await userEvent.unhover(button);
		act(() => button.focus());
		await act(() => new Promise((resolve) => setTimeout(resolve, 600)));
		expect(hint()).toBeNull();
	});

	it("an action whose hook returns null takes no slot, and a popover action opens its content", async () => {
		function Panel({ close }: { close: () => void }) {
			const [count] = useState(3);
			return (
				<button type="button" onClick={close}>
					{`${count} templates`}
				</button>
			);
		}
		const actions = registerAll(SLOT, [
			{ id: "hidden", useAction: () => null },
			{ id: "pick", useAction: () => ({ title: "Pick", icon: <i />, popover: Panel }) },
		]);
		mount(actions);
		await userEvent.click(await screen.findByRole("button", { name: "Pick" }));
		const inner = await screen.findByRole("button", { name: "3 templates" });
		// The same bubble as header actions and tooltips, above the input bar and pointing at the button.
		const bubble = inner.closest<HTMLElement>('[data-slot="popover-bubble"]');
		expect(bubble?.dataset.side).toBe("top");
		expect(bubble?.querySelector('[data-slot="bubble-arrow"]')).not.toBeNull();
		await userEvent.click(inner);
		await waitFor(() => expect(screen.queryByRole("button", { name: "3 templates" })).toBeNull());
		expect(screen.queryByRole("button", { name: "hidden" })).toBeNull();
	});
});
