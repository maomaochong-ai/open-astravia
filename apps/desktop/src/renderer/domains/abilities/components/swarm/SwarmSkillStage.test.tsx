// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SwarmSkillStage } from "./SwarmSkillStage";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
}));

const createSwarm = vi.fn(async (_draft: unknown) => undefined);

beforeEach(() => {
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			unobserve() {}
			disconnect() {}
		},
	);
	createSwarm.mockClear();
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			skills: {
				createSwarm,
				updateSwarm: vi.fn(async () => undefined),
				readSwarm: vi.fn(async () => null),
			},
		},
	});
});

afterEach(() => {
	vi.unstubAllGlobals();
});

it("accepts a multiline swarm skill description", async () => {
	render(
		<SwarmSkillStage
			target={{ kind: "create", draft: { name: "", description: "", color: 0, body: "" } }}
			onCopy={vi.fn()}
			onClose={vi.fn()}
		/>,
	);
	fireEvent.change(screen.getByPlaceholderText("abilities:swarm.stage.namePlaceholder"), {
		target: { value: "relay" },
	});
	const textareas = document.querySelectorAll("textarea");
	expect(textareas).toHaveLength(2);
	fireEvent.change(textareas[1]!, { target: { value: "Relay work\nUse for handoffs" } });
	fireEvent.change(textareas[0]!, { target: { value: "Hand off." } });
	fireEvent.click(screen.getByRole("button", { name: "abilities:swarm.stage.save" }));
	await waitFor(() =>
		expect(createSwarm).toHaveBeenCalledWith(
			expect.objectContaining({
				name: "relay",
				description: "Relay work\nUse for handoffs",
				body: "Hand off.",
			}),
		),
	);
});
