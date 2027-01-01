// @vitest-environment jsdom
import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FarsightActivityStore, setFarsightActivityStore } from "../src/activity-store";
import { FarsightCapsule } from "../src/capsule";
import type { FarsightCompanion } from "../src/companion";
import { writeFarsightPrefs } from "../src/preferences";
import { setFarsightRuntime } from "../src/runtime";

vi.mock("@astravia-org/plugin-sdk", async () => ({
	useTranslation: () => ({ locale: "zh", t: (key: string) => key }),
}));

vi.mock("@astravia-org/ui/button", () => ({
	Button: ({ children, variant: _variant, size: _size, ...props }: { children?: ReactNode; variant?: string; size?: string; [key: string]: unknown }) => (
		<button {...props}>{children}</button>
	),
}));

vi.mock("@astravia-org/theme-ui/plugin-ui", () => ({
	SegmentedControl: ({ items, value, onChange }: { items: readonly { key: string; label: string }[]; value: string; onChange: (key: string) => void }) => (
		<div role="tablist">
			{items.map((item) => (
				<button key={item.key} type="button" aria-pressed={item.key === value} onClick={() => onChange(item.key)}>
					{item.label}
				</button>
			))}
		</div>
	),
	MotionSelect: ({ value, onValueChange, options, ...props }: { value: string; onValueChange: (value: string) => void; options: readonly { value: string; label: string }[]; [key: string]: unknown }) => (
		<select aria-label={String(props["aria-label"] ?? "")} value={value} onChange={(event) => onValueChange(event.target.value)}>
			{options.map((option) => (
				<option key={option.value} value={option.value}>{option.label}</option>
			))}
		</select>
	),
}));


beforeEach(() => {
	window.localStorage.clear();
	writeFarsightPrefs({ collapsed: false, hidden: false, controlTarget: "frontmost" });
});

afterEach(() => {
	cleanup();
	setFarsightRuntime(null);
	setFarsightActivityStore(null);
});

describe("FarsightCapsule permission card", () => {
	it("shows missing cross-app permissions and requests them from the capsule", async () => {
		const store = new FarsightActivityStore();
		setFarsightActivityStore(store);
		let granted = false;
		const getPermissionStatus = vi.fn(async () => ({
			supported: true,
			microphone: true,
			accessibility: granted,
			screenRecording: granted,
		}));
		const requestPermission = vi.fn(async () => {
			granted = true;
			return true;
		});
		setFarsightRuntime({
			store,
			companion: {
				isBusy: () => false,
				cancel: () => undefined,
				handleTranscript: async () => null,
				getPermissionStatus,
				requestPermission,
			} as unknown as FarsightCompanion,
		});

		render(<FarsightCapsule />);
		expect(await screen.findByText("capsule.permissions.title")).toBeTruthy();
		expect(screen.getByText("capsule.permissions.accessibility")).toBeTruthy();
		expect(screen.getByText("capsule.permissions.screen")).toBeTruthy();
		expect(screen.queryByText("capsule.permissions.mic")).toBeNull();

		fireEvent.click(screen.getAllByRole("button", { name: "capsule.permissions.grant" })[0] as HTMLElement);
		await waitFor(() => expect(requestPermission).toHaveBeenCalledWith("accessibility"));
		await waitFor(() => expect(screen.queryByText("capsule.permissions.title")).toBeNull());
	});

	it("keeps showing transcripts after a plugin reactivation replaces the activity store", async () => {
		const companion = {
			isBusy: () => false,
			cancel: () => undefined,
			handleTranscript: async () => null,
			getPermissionStatus: async () => null,
		} as unknown as FarsightCompanion;
		const oldStore = new FarsightActivityStore();
		setFarsightActivityStore(oldStore);
		setFarsightRuntime({ store: oldStore, companion });
		render(<FarsightCapsule />);
		fireEvent.click(screen.getByRole("button", { name: "capsule.more" }));

		const freshStore = new FarsightActivityStore();
		setFarsightActivityStore(freshStore);
		setFarsightRuntime({ store: freshStore, companion });
		freshStore.pushEvent({ type: "transcript", source: "local", text: "滚动向下" });

		await waitFor(() => expect(screen.getAllByText("滚动向下").length).toBeGreaterThan(0), { timeout: 2000 });
	});
});

vi.mock("../src/i18n", () => ({
	useFarsightTranslation: () => ({ locale: "zh", t: (key: string) => key }),
	translateFarsight: (key: string) => key,
}));
