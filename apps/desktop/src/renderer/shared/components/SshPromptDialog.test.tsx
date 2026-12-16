// @vitest-environment jsdom
import type { SshPromptRequestEvent, SshPromptResponse } from "@/shared/ssh-prompt-ipc";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SshPromptDialog } from "./SshPromptDialog";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

describe("SshPromptDialog 并发提示队列（#157）", () => {
	let requestListener: ((event: SshPromptRequestEvent) => void) | undefined;
	let cancelListener: ((id: string) => void) | undefined;
	let responses: SshPromptResponse[];

	beforeEach(() => {
		responses = [];
		requestListener = undefined;
		cancelListener = undefined;
		(window as unknown as { astravia: unknown }).astravia = {
			ssh: {
				onPromptRequest: (listener: (event: SshPromptRequestEvent) => void) => {
					requestListener = listener;
					return () => {
						if (requestListener === listener) requestListener = undefined;
					};
				},
				onPromptCancelled: (listener: (id: string) => void) => {
					cancelListener = listener;
					return () => {
						if (cancelListener === listener) cancelListener = undefined;
					};
				},
				respondToPrompt: (response: SshPromptResponse) => {
					responses.push(response);
				},
			},
		};
	});

	afterEach(() => {
		cleanup();
	});

	it("并发到达的两条提示按队列依次展示，后一条不会覆盖并挂死前一条", async () => {
		const user = userEvent.setup();
		render(<SshPromptDialog />);

		act(() => {
			requestListener?.({
				id: "req-1",
				hostId: "host-a",
				hostLabel: "主机 A",
				kind: "password",
				prompt: "dev@host-a's password:",
				rememberable: true,
			});
			requestListener?.({
				id: "req-2",
				hostId: "host-b",
				hostLabel: "主机 B",
				kind: "password",
				prompt: "dev@host-b's password:",
				rememberable: true,
			});
		});

		// 先展示第一条，不能被第二条直接覆盖。
		expect(screen.getByText("dev@host-a's password:")).toBeTruthy();

		const input1 = screen.getByLabelText("sshPromptSecretLabel");
		await user.type(input1, "secret-a");
		await user.click(screen.getByRole("button", { name: "sshPromptSubmit" }));

		expect(responses).toEqual([{ id: "req-1", ok: true, value: "secret-a" }]);
		// 第一条提交后自动弹出排队中的第二条。
		expect(screen.getByText("dev@host-b's password:")).toBeTruthy();

		const input2 = screen.getByLabelText("sshPromptSecretLabel");
		await user.type(input2, "secret-b");
		await user.click(screen.getByRole("button", { name: "sshPromptSubmit" }));

		expect(responses).toEqual([
			{ id: "req-1", ok: true, value: "secret-a" },
			{ id: "req-2", ok: true, value: "secret-b" },
		]);
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("取消排队中的第一条后，自动展示下一条提示", () => {
		render(<SshPromptDialog />);

		act(() => {
			requestListener?.({
				id: "req-1",
				hostId: "host-a",
				hostLabel: "主机 A",
				kind: "confirm",
				prompt: "Are you sure you want to continue connecting (yes/no)?",
				rememberable: false,
			});
			requestListener?.({
				id: "req-2",
				hostId: "host-b",
				hostLabel: "主机 B",
				kind: "confirm",
				prompt: "Confirm host B fingerprint?",
				rememberable: false,
			});
		});

		expect(screen.getByText("Are you sure you want to continue connecting (yes/no)?")).toBeTruthy();

		act(() => {
			cancelListener?.("req-1");
		});

		expect(screen.getByText("Confirm host B fingerprint?")).toBeTruthy();
	});
});
