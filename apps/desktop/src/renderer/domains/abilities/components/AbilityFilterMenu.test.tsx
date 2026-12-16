// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type AbilityFilter, EMPTY_ABILITY_FILTER } from "../types";
import { AbilityFilterMenu } from "./AbilityFilterMenu";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const COUNTS = { skill: 7, mcp: 4, plugin: 26, bundle: 3 };

function Harness({ onChange }: { onChange: (filter: AbilityFilter) => void }) {
	const [filter, setFilter] = useState<AbilityFilter>(EMPTY_ABILITY_FILTER);
	return (
		<AbilityFilterMenu
			filter={filter}
			counts={COUNTS}
			showProvenance
			onChange={(next) => {
				onChange(next);
				setFilter(next);
			}}
		/>
	);
}

function openMenu() {
	const onChange = vi.fn();
	render(<Harness onChange={onChange} />);
	fireEvent.keyDown(screen.getByRole("button", { name: "filter.trigger" }), { key: "Enter" });
	return onChange;
}

const source = (name: string) => screen.getByRole("menuitemradio", { name: `filter.provenanceOption.${name}` });

afterEach(cleanup);

describe("AbilityFilterMenu", () => {
	it("switches the source from the button group and keeps the menu open", () => {
		const onChange = openMenu();
		expect(source("all").getAttribute("aria-checked")).toBe("true");
		fireEvent.click(source("market"));
		expect(onChange).toHaveBeenLastCalledWith({ ...EMPTY_ABILITY_FILTER, provenance: "market" });
		expect(source("market").getAttribute("aria-checked")).toBe("true");
		expect(source("all").getAttribute("aria-checked")).toBe("false");
		// 单选项只报 aria-checked，不能再带按钮组自己的 aria-pressed。
		expect(source("market").hasAttribute("aria-pressed")).toBe(false);
		// 按平台把玻璃画成扁平的样式靠这个标记匹配，不能被单选组盖掉。
		expect(source("market").closest('[data-slot="button-group"][data-variant="glass"]')).not.toBeNull();
	});

	it("keeps showing a type's count once it is checked", () => {
		const onChange = openMenu();
		const plugin = screen.getByRole("menuitemcheckbox", { name: /type\.plugin/ });
		fireEvent.click(plugin);
		expect(onChange).toHaveBeenLastCalledWith({ ...EMPTY_ABILITY_FILTER, types: ["plugin"] });
		expect(plugin.getAttribute("aria-checked")).toBe("true");
		expect(plugin.textContent).toContain("26");
	});
});
