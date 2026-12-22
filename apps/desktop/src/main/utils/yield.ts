/** 让出主进程事件循环一个回合，让排队的 IPC、定时器与 I/O 回调先跑。 */
export function yieldToEventLoop(): Promise<void> {
	return new Promise((resolve) => setImmediate(resolve));
}
