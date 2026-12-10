import type { HookDispatchOutcome } from "@astravia/ecosystem-adapter/hooks";

/**
 * 自动压缩的钩子在等待模型调用期间执行，生态钩子默认可以跑十分钟，而运行时核对一次上下文检查点
 * 只给五分钟：一个卡住的钩子就能把整轮任务判失败。这里给自动压缩的钩子单独设上限。
 */
export const AUTOMATIC_COMPACTION_HOOK_TIME_LIMIT_MS = 60_000;

/**
 * 跑一次压缩钩子，最多 `limitMs`。超时的钩子被中止并当作「没有返回」，
 * 既不能靠卡住阻止压缩，也不能靠卡住停止执行；调用方自己取消（`signal`）仍然原样抛出。
 */
export async function runCompactionHook(
	dispatch: (signal: AbortSignal) => Promise<HookDispatchOutcome>,
	signal: AbortSignal,
	limitMs = AUTOMATIC_COMPACTION_HOOK_TIME_LIMIT_MS,
): Promise<HookDispatchOutcome | undefined> {
	const limit = new AbortController();
	const timer = setTimeout(() => limit.abort(new Error(`Compaction hook exceeded ${limitMs}ms`)), limitMs);
	const hookSignal = AbortSignal.any([signal, limit.signal]);
	try {
		return await untilAborted(dispatch(hookSignal), hookSignal);
	} catch (error) {
		// 只有「钩子自己超时」被吞掉；调用方取消必须继续往上抛。
		if (limit.signal.aborted && !signal.aborted) return undefined;
		throw error;
	} finally {
		clearTimeout(timer);
	}
}

/** 信号一中止就以它的原因结算，即便被等待的工作并不理会这个信号。 */
export function untilAborted<T>(work: Promise<T> | T, signal: AbortSignal): Promise<T> {
	if (signal.aborted) return Promise.reject(signal.reason);
	return new Promise<T>((resolve, reject) => {
		const onAbort = () => reject(signal.reason);
		signal.addEventListener("abort", onAbort, { once: true });
		Promise.resolve(work)
			.then(resolve, reject)
			.finally(() => signal.removeEventListener("abort", onAbort));
	});
}
