import type { SshConnection } from "@astravia/ssh-transport";
import { describe, expect, it, vi } from "vitest";
import { createSshBackgroundCommandHost } from "./ssh-background-command-host.js";

type HelperCall = (method: string, params?: Record<string, unknown>) => Promise<unknown>;

function spawnBackground(
	helperCall: HelperCall,
	callbacks: {
		readonly onOutput?: (text: string) => void;
		readonly onExit?: (code: number | undefined) => void;
		readonly onError?: (error: Error) => void;
	},
) {
	const helper = { isClosed: false, call: vi.fn(helperCall) };
	const connection = { helper: async () => helper } as unknown as SshConnection;
	const process = createSshBackgroundCommandHost(connection).processOperations.spawn({
		command: "dev-server",
		cwd: "/srv/app",
		env: {},
		onOutput: callbacks.onOutput ?? (() => undefined),
		onExit: callbacks.onExit ?? (() => undefined),
		onError: callbacks.onError ?? (() => undefined),
	});
	return { process, helper };
}

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((res) => {
		resolve = res;
	});
	return { promise, resolve };
}

describe("远端后台任务（helper 托管）的停止竞态", () => {
	it("停止时只报告一次结束，并忽略仍在等待中的 proc.read 结果", async () => {
		const read = deferred<{
			data: string;
			nextOffset: number;
			status: { id: string; state: "exited"; exitCode: number };
		}>();
		const onExit = vi.fn();
		const onError = vi.fn();
		const onOutput = vi.fn();
		const { process, helper } = spawnBackground(
			async (method) => {
				if (method === "proc.spawn") return { id: "task-1", state: "live" };
				if (method === "proc.read") return read.promise;
				return undefined;
			},
			{ onExit, onError, onOutput },
		);

		await vi.waitFor(() => expect(helper.call.mock.calls.some(([method]) => method === "proc.read")).toBe(true));
		process.stop();
		expect(onExit).toHaveBeenCalledTimes(1);
		expect(onExit).toHaveBeenLastCalledWith(undefined);

		read.resolve({ data: "late output", nextOffset: 11, status: { id: "task-1", state: "exited", exitCode: 0 } });
		await new Promise((resolve) => setTimeout(resolve, 20));

		expect(onExit).toHaveBeenCalledTimes(1);
		expect(onOutput).not.toHaveBeenCalled();
		expect(onError).not.toHaveBeenCalled();
		expect(helper.call.mock.calls.some(([method, params]) => method === "proc.kill" && params?.id === "task-1")).toBe(
			true,
		);
	});

	it("在 proc.spawn 返回前停止：结束只报告一次，并收掉刚创建的远端任务", async () => {
		const spawn = deferred<{ id: string; state: "live" }>();
		const onExit = vi.fn();
		const onError = vi.fn();
		const { process, helper } = spawnBackground(
			async (method) => {
				if (method === "proc.spawn") return spawn.promise;
				return undefined;
			},
			{ onExit, onError },
		);

		await vi.waitFor(() => expect(helper.call.mock.calls.some(([method]) => method === "proc.spawn")).toBe(true));
		process.stop();
		expect(onExit).toHaveBeenCalledTimes(1);
		expect(onExit).toHaveBeenLastCalledWith(undefined);

		spawn.resolve({ id: "task-2", state: "live" });
		await vi.waitFor(() =>
			expect(
				helper.call.mock.calls.some(([method, params]) => method === "proc.remove" && params?.id === "task-2"),
			).toBe(true),
		);

		expect(helper.call.mock.calls.some(([method, params]) => method === "proc.kill" && params?.id === "task-2")).toBe(
			true,
		);
		expect(helper.call.mock.calls.some(([method]) => method === "proc.read")).toBe(false);
		expect(onExit).toHaveBeenCalledTimes(1);
		expect(onError).not.toHaveBeenCalled();
	});

	it("任务自然结束后再停止不会再次报告结束", async () => {
		const onExit = vi.fn();
		const onError = vi.fn();
		const { process, helper } = spawnBackground(
			async (method) => {
				if (method === "proc.spawn") return { id: "task-3", state: "live" };
				if (method === "proc.read") {
					return { data: "", nextOffset: 0, status: { id: "task-3", state: "exited", exitCode: 0 } };
				}
				return undefined;
			},
			{ onExit, onError },
		);

		await vi.waitFor(() => expect(onExit).toHaveBeenCalledWith(0));
		process.stop();
		await new Promise((resolve) => setTimeout(resolve, 20));

		expect(onExit).toHaveBeenCalledTimes(1);
		expect(onError).not.toHaveBeenCalled();
		expect(helper.call.mock.calls.some(([method]) => method === "proc.kill")).toBe(false);
	});
});
