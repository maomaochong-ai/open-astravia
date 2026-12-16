// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
	NotificationSettingsView,
	type NotificationSettingsViewProps,
} from "@astravia-org/theme-ui/settings";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(cleanup);

function props(overrides: Partial<NotificationSettingsViewProps> = {}): NotificationSettingsViewProps {
	return {
		section: { id: "notifications" },
		sectionTitle: "通知",
		labels: {
			systemNotifications: "系统通知",
			systemNotificationsDescription: "说明",
			soundNotifications: "提示音",
			soundNotificationsDescription: "任务完成时播放提示音",
			soundTiming: "提示音时机",
			soundPicker: "选择提示音",
			soundPickerDescription: "点一下即可试听并换上。",
			close: "关闭",
			scopes: { "background-only": "仅后台", "away-from-session": "离开会话", always: "始终" },
		},
		notificationsEnabled: true,
		soundEnabled: true,
		soundScope: "always",
		soundOptions: [
			{ id: "soft-chime", label: "柔和和弦", description: "最安静的一款。", peaks: [10, 40, 20], durationMs: 500 },
			{ id: "warm-tone", label: "温润单音", description: "圆润的中音。", peaks: [10, 60, 30], durationMs: 630 },
		],
		soundId: "soft-chime",
		soundPlayback: null,
		onNotificationsEnabledChange: vi.fn(),
		onSoundEnabledChange: vi.fn(),
		onSoundScopeChange: vi.fn(),
		onSoundSelect: vi.fn(),
		...overrides,
	};
}

describe("NotificationSettingsView", () => {
	it("lets the user toggle system notifications and sound switch", async () => {
		const user = userEvent.setup();
		const input = props();
		const view = render(<NotificationSettingsView {...input} />);

		const switches = view.getAllByRole("switch");
		await user.click(switches[0] as HTMLElement);
		expect(input.onNotificationsEnabledChange).toHaveBeenCalledWith(false);

		await user.click(switches[1] as HTMLElement);
		expect(input.onSoundEnabledChange).toHaveBeenCalledWith(false);
	});

	it("opens the sound picker, selects a cue, and hides it when sound is disabled", async () => {
		const user = userEvent.setup();
		const input = props();
		const view = render(<NotificationSettingsView {...input} />);

		await user.click(view.getByRole("button", { name: /选择提示音/ }));
		// 舞台里每段音是一张单选卡；点中就同时试听并换上。
		const options = await view.findAllByRole("radio");
		expect(options).toHaveLength(2);
		await user.click(options[1] as HTMLElement);
		expect(input.onSoundSelect).toHaveBeenCalledWith("warm-tone");

		view.rerender(<NotificationSettingsView {...input} soundEnabled={false} />);
		expect(view.queryByRole("button", { name: /选择提示音/ })).toBeNull();
		expect(view.queryByText("提示音时机")).toBeNull();
	});
});
