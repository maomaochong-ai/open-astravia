import type { HookDispatchOutcome } from "@astravia/ecosystem-adapter/hooks";
import { describe, expect, it } from "vitest";
import { runCompactionHook } from "../../../src/compaction/runtime/compaction-hook-limit.js";

/**
 * 自动压缩的钩子在模型调用等待期间跑。生态钩子默认能跑十分钟，而运行时核对一次检查点只给
 * 五分钟：卡住的钩子不该把整轮任务判失败，超时就当它没返回。
 */
describe("runCompactionHook", () => {
	it("准时结束的钩子原样返回结果", async () => {
		const outcome = await runCompactionHook(async () => OUTCOME, new AbortController().signal, 50);

		expect(outcome).toBe(OUTCOME);
	});

	it("超过上限的钩子被中止，并按没有返回处理（既不阻止也不停止压缩）", async () => {
		let hookSignal: AbortSignal | undefined;

		const outcome = await runCompactionHook(
			(signal) => {
				hookSignal = signal;
				return new Promise<HookDispatchOutcome>(() => undefined);
			},
			new AbortController().signal,
			10,
		);

		expect(outcome).toBeUndefined();
		expect(hookSignal?.aborted).toBe(true);
	});

	it("调用方取消时仍然抛出，不被当成钩子超时", async () => {
		const caller = new AbortController();
		const pending = runCompactionHook(() => new Promise<HookDispatchOutcome>(() => undefined), caller.signal, 1_000);

		caller.abort(new Error("turn cancelled"));

		await expect(pending).rejects.toThrow("turn cancelled");
	});
});

const OUTCOME = { shouldBlock: true, blockReason: "blocked", runs: [] } as unknown as HookDispatchOutcome;
