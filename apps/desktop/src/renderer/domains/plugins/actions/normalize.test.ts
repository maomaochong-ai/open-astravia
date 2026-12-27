import { describe, expect, it } from "vitest";
import { normalizePluginAction, PLUGIN_ACTION_LIMITS, pluginActionSignature } from "./normalize";

const icon = "icon";

describe("normalizePluginAction", () => {
	it("null means not applicable, without a problem", () => {
		expect(normalizePluginAction(null)).toEqual({ value: null });
	});

	it("requires a title, an icon and exactly some behaviour", () => {
		expect(normalizePluginAction({ icon, onClick: () => {} }).problem).toMatch(/title/);
		expect(normalizePluginAction({ title: "t", onClick: () => {} }).problem).toMatch(/icon/);
		expect(normalizePluginAction({ title: "t", icon }).problem).toMatch(/onClick/);
	});

	it("prefers menuItems over popover over onClick", () => {
		const onSelect = () => {};
		const menu = normalizePluginAction({
			title: "t",
			icon,
			onClick: () => {},
			popover: () => null,
			menuItems: [{ id: "a", label: "A", onSelect }],
		});
		expect(menu.value?.behavior.type).toBe("menu");
		const popover = normalizePluginAction({ title: "t", icon, onClick: () => {}, popover: () => null });
		expect(popover.value?.behavior.type).toBe("popover");
		expect(normalizePluginAction({ title: "t", icon, onClick: () => {} }).value?.behavior.type).toBe("click");
	});

	it("clips the title and caps the menu", () => {
		const long = "x".repeat(100);
		const items = Array.from({ length: 30 }, (_, index) => ({ id: `i${index}`, label: long, onSelect: () => {} }));
		const { value } = normalizePluginAction({ title: long, icon, menuItems: items });
		expect(value?.title).toHaveLength(PLUGIN_ACTION_LIMITS.title);
		expect(value?.behavior.type === "menu" && value.behavior.items).toHaveLength(PLUGIN_ACTION_LIMITS.menuItems);
	});

	it("drops malformed and duplicate menu items; an empty menu falls through to the next behaviour", () => {
		const onSelect = () => {};
		const { value } = normalizePluginAction({
			title: "t",
			icon,
			onClick: () => {},
			menuItems: [{ id: "a", label: "", onSelect }, { id: "b", label: "B" }, null],
		});
		expect(value?.behavior.type).toBe("click");
	});

	it("accepts only positive numbers or true as a badge", () => {
		const base = { title: "t", icon, onClick: () => {} };
		expect(normalizePluginAction({ ...base, badge: 3 }).value?.badge).toBe(3);
		expect(normalizePluginAction({ ...base, badge: true }).value?.badge).toBe(true);
		expect(normalizePluginAction({ ...base, badge: 0 }).value?.badge).toBeUndefined();
		expect(normalizePluginAction({ ...base, badge: "9" }).value?.badge).toBeUndefined();
		expect(normalizePluginAction({ ...base, badge: Number.NaN }).value?.badge).toBeUndefined();
	});
});

describe("pluginActionSignature", () => {
	const ids = (component: object) => (component as { id?: number }).id ?? 0;
	const base = () => ({ title: "t", icon: { type: "span", props: { className: "a" } }, onClick: () => {} });
	const sig = (raw: object) => {
		const { value } = normalizePluginAction(raw);
		if (!value) throw new Error("invalid");
		return pluginActionSignature(value, ids);
	};

	it("republishes when an action switches between a plain label and a readout", () => {
		expect(sig({ ...base(), label: "≈12 tok/s" })).not.toBe(
			sig({ ...base(), label: "≈12 tok/s", labelRole: "readout" }),
		);
	});

	it("is stable across re-renders that only produce new callbacks and element objects", () => {
		expect(sig(base())).toBe(sig(base()));
	});

	it("changes when something visible changes", () => {
		const original = sig(base());
		expect(sig({ ...base(), title: "u" })).not.toBe(original);
		expect(sig({ ...base(), badge: 2 })).not.toBe(original);
		expect(sig({ ...base(), active: true })).not.toBe(original);
		expect(sig({ ...base(), disabled: true })).not.toBe(original);
		expect(sig({ ...base(), icon: { type: "span", props: { className: "b" } } })).not.toBe(original);
	});

	it("tracks menu labels and disabled flags but not the select callbacks", () => {
		const menu = (disabled: boolean) => ({
			...base(),
			onClick: undefined,
			menuItems: [{ id: "a", label: "A", disabled, onSelect: () => {} }],
		});
		expect(sig(menu(false))).toBe(sig(menu(false)));
		expect(sig(menu(false))).not.toBe(sig(menu(true)));
	});
});

describe("2.11.0 declarations", () => {
	const base = { title: "t", icon, onClick: () => {} };

	it("clips the label and drops a blank one", () => {
		const { value } = normalizePluginAction({ ...base, label: "x".repeat(60) });
		expect(value?.label).toHaveLength(PLUGIN_ACTION_LIMITS.label);
		expect(normalizePluginAction({ ...base, label: "   " }).value?.label).toBeUndefined();
	});

	it("keeps labelRole only as a readout that has a label to show", () => {
		expect(normalizePluginAction({ ...base, label: "≈12 tok/s", labelRole: "readout" }).value?.labelRole).toBe(
			"readout",
		);
		// caption 就是默认语义，非法值同样按默认处理；没有文字时这个角色无从谈起。
		expect(normalizePluginAction({ ...base, label: "main", labelRole: "caption" }).value?.labelRole).toBeUndefined();
		expect(normalizePluginAction({ ...base, label: "main", labelRole: "loud" }).value?.labelRole).toBeUndefined();
		expect(normalizePluginAction({ ...base, labelRole: "readout" }).value?.labelRole).toBeUndefined();
	});

	it("accepts only known tones", () => {
		expect(normalizePluginAction({ ...base, tone: "danger" }).value?.tone).toBe("danger");
		// neutral 就是默认外观，不必写进声明里。
		expect(normalizePluginAction({ ...base, tone: "neutral" }).value?.tone).toBeUndefined();
		expect(normalizePluginAction({ ...base, tone: "loud" }).value?.tone).toBeUndefined();
	});

	it("keeps a disabled reason only when the action is actually disabled", () => {
		expect(
			normalizePluginAction({ ...base, disabled: true, disabledReason: "merge in progress" }).value?.disabledReason,
		).toBe("merge in progress");
		expect(normalizePluginAction({ ...base, disabledReason: "nope" }).value?.disabledReason).toBeUndefined();
	});

	it("accepts structured menu items without onSelect for decorative kinds", () => {
		const { value } = normalizePluginAction({
			title: "t",
			icon,
			menuItems: [
				{ id: "h", kind: "label", label: "Branches" },
				{ id: "l", kind: "loading", label: "Loading" },
				{ id: "e", kind: "empty", label: "Nothing here" },
				{ id: "a", kind: "radio", label: "main", checked: true, onSelect: () => {} },
			],
		});
		const items = value?.behavior.type === "menu" ? value.behavior.items : [];
		expect(items.map((item) => item.kind)).toEqual(["label", "loading", "empty", "radio"]);
		expect(items[1]?.disabled).toBe(true);
		expect(items[3]?.checked).toBe(true);
	});

	it("drops interactive items that cannot fire, and submenus without children", () => {
		const { value } = normalizePluginAction({
			title: "t",
			icon,
			menuItems: [
				{ id: "a", label: "no handler" },
				{ id: "b", kind: "submenu", label: "empty submenu" },
				{
					id: "c",
					kind: "submenu",
					label: "Branches",
					children: [{ id: "c1", label: "main", onSelect: () => {} }],
				},
			],
		});
		const items = value?.behavior.type === "menu" ? value.behavior.items : [];
		expect(items.map((item) => item.id)).toEqual(["c"]);
		expect(items[0]?.children?.map((child) => child.id)).toEqual(["c1"]);
	});

	it("supports only one submenu level", () => {
		const { value } = normalizePluginAction({
			title: "t",
			icon,
			onClick: () => {},
			menuItems: [
				{
					id: "a",
					kind: "submenu",
					label: "A",
					children: [
						{ id: "b", kind: "submenu", label: "B", children: [{ id: "c", label: "C", onSelect: () => {} }] },
					],
				},
			],
		});
		// 第二层子菜单超出深度上限被丢弃，于是外层也空了、跟着消失；整个菜单退回到 onClick。
		expect(value?.behavior.type).toBe("click");
	});

	it("normalizes the object form of a popover, and rejects one without a component", () => {
		const Component = () => null;
		const { value } = normalizePluginAction({
			title: "t",
			icon,
			popover: { component: Component, size: "lg", host: "dialog", title: "Commit" },
		});
		expect(value?.behavior).toMatchObject({
			type: "popover",
			popover: { component: Component, size: "lg", host: "dialog", dialogTitle: "Commit" },
		});
		const fallback = normalizePluginAction({ title: "t", icon, onClick: () => {}, popover: { size: "lg" } });
		expect(fallback.value?.behavior.type).toBe("click");
	});

	it("keeps promoteWhenActive", () => {
		expect(normalizePluginAction({ ...base, promoteWhenActive: true }).value?.promoteWhenActive).toBe(true);
		expect(normalizePluginAction(base).value?.promoteWhenActive).toBe(false);
	});
});

describe("tooltip description (2.16.0)", () => {
	const declare = (tooltipDescription: unknown) =>
		normalizePluginAction({ title: "t", icon, onClick: () => {}, tooltipDescription }).value;

	it("keeps a trimmed description, clipped to the cap; blank or non-string is dropped", () => {
		expect(declare("  Rewrite the draft  ")?.tooltipDescription).toBe("Rewrite the draft");
		expect(declare("x".repeat(200))?.tooltipDescription).toHaveLength(PLUGIN_ACTION_LIMITS.tooltipDescription);
		expect(declare("   ")).not.toHaveProperty("tooltipDescription");
		expect(declare(42)).not.toHaveProperty("tooltipDescription");
	});

	it("republishes when the description changes", () => {
		const sig = (text: string) => {
			const value = declare(text);
			if (!value) throw new Error("invalid");
			return pluginActionSignature(value, () => 0);
		};
		expect(sig("a")).toBe(sig("a"));
		expect(sig("a")).not.toBe(sig("b"));
	});
});

describe("tooltip links (2.15.0)", () => {
	const link = (id: string, label = id) => ({ id, label, onSelect: () => {} });

	it("keeps well-formed links up to the cap, dropping blank, callback-less and duplicate ones", () => {
		const { value } = normalizePluginAction({
			title: "t",
			icon,
			onClick: () => {},
			tooltipLinks: [
				link("settings"),
				{ id: "no-callback", label: "x" },
				link("blank", "  "),
				link("settings", "again"),
				link("help"),
				link("docs"),
				link("extra"),
			],
		});
		expect(value?.tooltipLinks.map((entry) => entry.id)).toEqual(["settings", "help", "docs"]);
		expect(PLUGIN_ACTION_LIMITS.tooltipLinks).toBe(3);
	});

	it("republishes when a link label changes, not when only its callback does", () => {
		const sig = (label: string) => {
			const { value } = normalizePluginAction({
				title: "t",
				icon,
				onClick: () => {},
				tooltipLinks: [link("s", label)],
			});
			if (!value) throw new Error("invalid");
			return pluginActionSignature(value, () => 0);
		};
		expect(sig("Settings")).toBe(sig("Settings"));
		expect(sig("Settings")).not.toBe(sig("Preferences"));
	});
});
