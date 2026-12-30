// @vitest-environment jsdom
/** 「团队协作」选择器：不使用蜂巢排第一，搜索时让位给命中的蜂巢结果。 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NewSessionSwarmModel } from "./useNewSessionSwarm";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("../../hooks/useSwarmAvailability", () => ({
	useSwarmAvailability: () => null,
	SWARM_UNAVAILABLE_REASON_KEYS: {},
}));
vi.mock("../input-bar/editor/inputEditorHandle", () => ({ focusInputEditor: () => undefined }));

const { NewSessionSwarmSelector } = await import("./NewSessionSwarmSelector.js");

const MODEL: Omit<NewSessionSwarmModel, "creating" | "onCreatingChange"> = {
	options: [
		{ name: "swarm", label: "Hive", description: "Use a swarm", bee: null },
		{ name: "relay", label: "Relay", description: "Relay work", bee: null },
	],
	selected: null,
	off: false,
	onSelect: vi.fn(),
	onOffChange: vi.fn(),
};

function renderOpen(): void {
	render(
		<NewSessionSwarmSelector
			{...MODEL}
			creating={false}
			onCreatingChange={vi.fn()}
			open
			onOpenChange={vi.fn()}
		/>,
	);
}

beforeEach(() => {
	vi.clearAllMocks();
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe(): void {}
			unobserve(): void {}
			disconnect(): void {}
		},
	);
});

describe("NewSessionSwarmSelector", () => {
	it("lists the choice without a swarm first, then only swarm skills in model order", async () => {
		renderOpen();
		const items = await screen.findAllByRole("option");
		expect(items.map((item) => item.textContent)).toEqual([
			"newSession.swarmSelector.offnewSession.swarmSelector.offDescription",
			"HiveUse a swarm",
			"RelayRelay work",
		]);
	});

	it("moves the no-swarm choice behind search hits so Enter picks a swarm", async () => {
		const user = userEvent.setup();
		renderOpen();
		const search = await screen.findByRole("searchbox", { name: "newSession.swarmSelector.searchPlaceholder" });
		await user.type(search, "relay");
		expect(screen.getAllByRole("option").map((item) => item.textContent)).toEqual(["RelayRelay work"]);
	});
});
