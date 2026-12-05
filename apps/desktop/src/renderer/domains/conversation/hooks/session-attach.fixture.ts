import type { HistoryEntry } from "@astravia/runtime-core";
import { vi } from "vitest";
import { fullHistoryDelta } from "./history-delta.fixture";

interface SessionApiMock {
	readonly subscribe: (sessionId: string, handler: (event: unknown) => void) => Promise<() => void>;
	readonly getFullHistory?: (sessionId: string) => Promise<unknown>;
	getHistorySince?: (sessionId: string, cursor: unknown) => Promise<unknown>;
}

/**
 * Give a mocked `window.astravia.session` the `attach` call built from its own
 * `getFullHistory` and `subscribe` mocks. Both are read at call time, so a test
 * that swaps `subscribe` later still captures the handler.
 *
 * 同时补上 `getHistorySince`：会话切进去之后的历史同步走增量通道，测试里没有它
 * 会在终态事件到达时抛 `is not a function`。默认实现是把 `getFullHistory` 的结果
 * 包成全量回包——测试关心的是「最终历史是什么」，不是「省了多少字节」；
 * 需要验证增量语义的用例自己覆盖这个字段。
 */
export function withSessionAttach<T extends object>(api: T): T & { attach: ReturnType<typeof vi.fn> } {
	const source = api as unknown as SessionApiMock;
	if (!source.getHistorySince) {
		source.getHistorySince = async (sessionId: string) => {
			const history = source.getFullHistory ? await source.getFullHistory(sessionId) : [];
			return fullHistoryDelta((history ?? []) as HistoryEntry[]);
		};
	}
	return Object.assign(api, {
		attach: vi.fn(
			async (
				sessionId: string,
				handlers: { onSnapshot: (snapshot: { history: unknown }) => void; onEvent: (event: unknown) => void },
			) => {
				const history = source.getFullHistory ? await source.getFullHistory(sessionId) : [];
				handlers.onSnapshot({ history: history ?? [] });
				return source.subscribe(sessionId, handlers.onEvent);
			},
		),
	});
}
