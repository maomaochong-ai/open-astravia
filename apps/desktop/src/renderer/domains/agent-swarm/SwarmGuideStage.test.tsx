// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({
		t: (key: string) => key,
		i18n: { language: "en" },
	}),
}));

const openExternal = vi.fn();
Object.defineProperty(window, "astravia", {
	configurable: true,
	value: { shell: { openExternal } },
});

const { SwarmGuideStage } = await import("./SwarmGuideStage");

afterEach(() => {
	cleanup();
	openExternal.mockReset();
});

describe("SwarmGuideStage", () => {
	it("opens the swarm docs page from the docs entry", () => {
		render(<SwarmGuideStage onClose={() => undefined} />);

		fireEvent.click(screen.getByRole("button", { name: /guide\.docs/ }));

		expect(openExternal).toHaveBeenCalledWith("https://docs.astravia.dev/product/swarm/");
	});
});
