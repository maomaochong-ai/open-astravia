// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { PluginScheduleStatus } from "@astravia-org/plugin-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PluginSchedulesSection } from "./PluginSchedulesSection";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({
		t: (key: string, values?: { name?: string }) => (values?.name ? `${key}:${values.name}` : key),
		i18n: { language: "zh" },
	}),
}));

const task: PluginScheduleStatus = {
	id: "refresh",
	label: "刷新数据",
	state: "idle",
	disabled: false,
	lastRunAt: 1_800_000_000_000,
	lastFinishedAt: 1_800_000_001_000,
	lastStatus: "failed",
	lastError: "HTTP 500",
	nextRunAt: 1_800_003_600_000,
	progress: null,
};
let tasks: PluginScheduleStatus[] = [];
let publish: (event: { pluginId: string; status: PluginScheduleStatus }) => void = () => undefined;

beforeEach(() => {
	tasks = [task];
	Object.assign(window, {
		astravia: {
			pluginHost: {
				onScheduleChanged: (handler: typeof publish) => {
					publish = handler;
					return () => undefined;
				},
				manage: {
					listSchedules: async () => tasks,
					setScheduleEnabled: async (pluginId: string, _id: string, enabled: boolean) =>
						publish({
							pluginId,
							status: { ...task, disabled: !enabled, nextRunAt: enabled ? task.nextRunAt : null },
						}),
				},
			},
		},
	});
});

afterEach(cleanup);

describe("PluginSchedulesSection", () => {
	it("shows the next run and the last failure, and lets the user turn a task off", async () => {
		render(<PluginSchedulesSection pluginId="seo" />);
		await screen.findByText("刷新数据");
		expect(screen.getByTitle("HTTP 500").textContent).toBe("plugin.schedules.next · plugin.schedules.last.failed");

		const toggle = screen.getByRole("switch", { name: "plugin.schedules.toggle:刷新数据" });
		fireEvent.click(toggle);
		await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("false"));
		expect(screen.getByTitle("HTTP 500").textContent).toContain("plugin.schedules.off");
	});

	it("takes no space for plugins without scheduled tasks", async () => {
		tasks = [];
		const { container } = render(<PluginSchedulesSection pluginId="seo" />);
		await waitFor(() => expect(container.innerHTML).toBe(""));
	});
});
