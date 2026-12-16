// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import type { AbilityBannerIcon } from "../types";
import { AbilitiesBanner } from "./AbilitiesBanner";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string, values?: { n?: number }) => (values?.n ? `${key} ${values.n}` : key) }),
}));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));

const icons: AbilityBannerIcon[] = ["a", "b", "c"].map((id) => ({ id, type: "skill", title: id, description: "" }));

it("keeps the slide indicators reachable and switches slides when one is clicked", async () => {
	render(<AbilitiesBanner icons={icons} />);
	// 按角色查询会跳过 aria-hidden 子树：指示点若被放进插图层，这里就找不到。
	expect(screen.getByRole("button", { name: "banner.goTo 1" }).getAttribute("aria-current")).toBe("true");

	await userEvent.setup().click(screen.getByRole("button", { name: "banner.goTo 3" }));
	expect(screen.getByRole("button", { name: "banner.goTo 3" }).getAttribute("aria-current")).toBe("true");
	expect(screen.getByRole("button", { name: "banner.goTo 1" }).getAttribute("aria-current")).toBe("false");
});
