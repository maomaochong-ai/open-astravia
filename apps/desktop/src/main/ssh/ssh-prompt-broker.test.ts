import { beforeEach, describe, expect, it, vi } from "vitest";
import { SSH_PROMPT_CHANNELS } from "../../shared/ssh-prompt-ipc.js";

const sentMessages: Array<{ channel: string; payload: unknown }> = [];

vi.mock("electron", () => ({
	BrowserWindow: {
		getAllWindows: () => [
			{
				isDestroyed: () => false,
				webContents: {
					isDestroyed: () => false,
					send: (channel: string, payload: unknown) => {
						sentMessages.push({ channel, payload });
					},
				},
			},
		],
	},
	ipcMain: {
		on: () => {},
	},
}));

describe("ssh-prompt-broker 退出取消（#158）", () => {
	beforeEach(() => {
		sentMessages.length = 0;
	});

	it("cancelAllSshPrompts 立即拒绝所有等待中的提示，避免退出卡在 3 分钟超时", async () => {
		const { askSshPromptInRenderer, cancelAllSshPrompts } = await import("./ssh-prompt-broker.js");

		const pending = askSshPromptInRenderer({
			hostId: "host-1",
			hostLabel: "远端开发机",
			kind: "password",
			prompt: "password:",
			rememberable: true,
		});

		cancelAllSshPrompts();

		await expect(pending).resolves.toEqual({ ok: false });
		expect(sentMessages.some((msg) => msg.channel === SSH_PROMPT_CHANNELS.CANCEL)).toBe(true);
	});
});
