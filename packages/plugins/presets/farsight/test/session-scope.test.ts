import { describe, expect, it, vi } from "vitest";
import { createFarsightTaskSender } from "../src/session-delegate";
import { planFarsightSessionScope } from "../src/session-scope";

describe("farsight session scope policy", () => {
	it("continues the already open conversation for voice, text and suggestion tasks", () => {
		expect(planFarsightSessionScope({ activeSessionId: "runtime-1", cwd: "C:/workspace" })).toEqual({
			kind: "continue",
		});
	});

	it("creates a new session only when no conversation is open and a workspace is known", () => {
		expect(planFarsightSessionScope({ activeSessionId: null, cwd: "C:/workspace" })).toEqual({
			kind: "create",
			cwd: "C:/workspace",
		});
	});

	it("reports unavailable when neither an open session nor a workspace exists", () => {
		expect(planFarsightSessionScope({ activeSessionId: null, cwd: null })).toEqual({ kind: "unavailable" });
		expect(planFarsightSessionScope({ activeSessionId: "  ", cwd: " " })).toEqual({ kind: "unavailable" });
	});

	it("sends into the open session without creating another one", async () => {
		const createSession = vi.fn();
		const sendPrompt = vi.fn(async () => ({ status: "sent" }));
		const send = createFarsightTaskSender({
			getActiveConversationId: () => "runtime-open",
			getWorkspaceCwd: () => "C:/workspace",
			createSession,
			sendPrompt,
			t: (key) => key,
		});
		await expect(send("继续处理当前项目")).resolves.toEqual({ status: "sent" });
		expect(createSession).not.toHaveBeenCalled();
		expect(sendPrompt).toHaveBeenCalledWith("继续处理当前项目");
	});

	it("creates a session once, then continues the newly opened session", async () => {
		let active: string | null = null;
		const createSession = vi.fn(async (cwd: string) => ({ id: "runtime-new", cwd, sessionPath: "/s/new.jsonl" }));
		const sendPrompt = vi.fn(async () => ({ status: "sent" }));
		const send = createFarsightTaskSender({
			getActiveConversationId: () => active,
			getWorkspaceCwd: () => "C:/workspace",
			createSession,
			sendPrompt,
			onConversationState: (state) => {
				active = state.id;
			},
			t: (key) => key,
		});
		await expect(send("第一项任务")).resolves.toEqual({ status: "sent", sessionPath: "/s/new.jsonl" });
		await expect(send("第二项任务")).resolves.toEqual({ status: "sent" });
		expect(createSession).toHaveBeenCalledTimes(1);
		expect(createSession).toHaveBeenCalledWith("C:/workspace", { navigate: true });
		expect(sendPrompt).toHaveBeenCalledTimes(2);
	});

	it("serializes concurrent calls so only one session is created and both prompts are sent", async () => {
		let active: string | null = null;
		let releaseCreate: (() => void) | undefined;
		const createGate = new Promise<void>((resolve) => {
			releaseCreate = resolve;
		});
		const createSession = vi.fn(async (cwd: string) => {
			await createGate;
			return { id: "runtime-new", cwd, sessionPath: "/s/new.jsonl" };
		});
		const prompts: string[] = [];
		const sendPrompt = vi.fn(async (prompt: string) => {
			await Promise.resolve();
			prompts.push(prompt);
			return { status: "sent" };
		});
		const send = createFarsightTaskSender({
			getActiveConversationId: () => active,
			getWorkspaceCwd: () => "C:/workspace",
			createSession,
			sendPrompt,
			onConversationState: (state) => {
				active = state.id;
			},
			t: (key) => key,
		});

		const first = send("第一项任务");
		const second = send("第二项任务");
		await vi.waitFor(() => expect(createSession).toHaveBeenCalledTimes(1));
		await Promise.resolve();
		expect(sendPrompt).not.toHaveBeenCalled();
		releaseCreate?.();

		await expect(first).resolves.toEqual({ status: "sent", sessionPath: "/s/new.jsonl" });
		await expect(second).resolves.toEqual({ status: "sent" });
		expect(createSession).toHaveBeenCalledTimes(1);
		expect(sendPrompt).toHaveBeenCalledTimes(2);
		expect(prompts).toEqual(["第一项任务", "第二项任务"]);
	});

	it("reports a failure instead of creating a session when no workspace is available", async () => {
		const sendPrompt = vi.fn();
		const send = createFarsightTaskSender({
			getActiveConversationId: () => null,
			getWorkspaceCwd: () => null,
			createSession: vi.fn(),
			sendPrompt,
			t: (key) => (key === "companion.error.noWorkspace" ? "没有工作目录" : key),
		});
		await expect(send("任务")).resolves.toEqual({
			status: "failed",
			error: { message: "没有工作目录" },
		});
		expect(sendPrompt).not.toHaveBeenCalled();
	});
});
