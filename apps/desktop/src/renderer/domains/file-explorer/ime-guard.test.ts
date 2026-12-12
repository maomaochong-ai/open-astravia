// @vitest-environment jsdom

/**
 * 输入法组合态守卫（theme-ui 的 `useImeCompositionGuard`）的两种判定：
 * - `shouldIgnoreKey`：文本输入框用（回车是发送，宁可多按一次，也不能把半句候选发出去）；
 * - `isComposing`：重命名 / 新建这类「回车必须可靠提交」的输入框用，不带时间窗口。
 *
 * 放在 desktop 侧测：theme-ui 没有渲染测试依赖，而这里的行为由桌面侧这两个输入框直接消费。
 */

import type { ImeCompositionKeyEvent } from "@astravia-org/theme-ui/shared";
import { useImeCompositionGuard } from "@astravia-org/theme-ui/shared";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

function key(overrides: { keyCode?: number; isComposing?: boolean } = {}): ImeCompositionKeyEvent {
	return {
		nativeEvent: { isComposing: overrides.isComposing ?? false },
		keyCode: overrides.keyCode ?? 13,
	};
}

describe("useImeCompositionGuard", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it("组合输入进行中，两种判定都放行按键", () => {
		const { result } = renderHook(() => useImeCompositionGuard());
		act(() => result.current.onCompositionStart());
		expect(result.current.isComposing(key({ isComposing: true }))).toBe(true);
		expect(result.current.shouldIgnoreKey(key({ isComposing: true }))).toBe(true);
		act(() => result.current.onCompositionEnd());
	});

	it("keyCode 229（Chromium 的 IME 处理键）同样算组合输入", () => {
		const { result } = renderHook(() => useImeCompositionGuard());
		expect(result.current.isComposing(key({ keyCode: 229 }))).toBe(true);
		expect(result.current.shouldIgnoreKey(key({ keyCode: 229 }))).toBe(true);
	});

	it("上屏后的窗口只影响 shouldIgnoreKey，不影响 isComposing", () => {
		const { result } = renderHook(() => useImeCompositionGuard());
		act(() => {
			result.current.onCompositionStart();
			result.current.onCompositionEnd();
		});
		act(() => vi.advanceTimersByTime(10));

		expect(result.current.shouldIgnoreKey(key())).toBe(true);
		expect(result.current.isComposing(key())).toBe(false);

		act(() => vi.advanceTimersByTime(200));
		expect(result.current.shouldIgnoreKey(key())).toBe(false);
		expect(result.current.isComposing(key())).toBe(false);
	});
});
