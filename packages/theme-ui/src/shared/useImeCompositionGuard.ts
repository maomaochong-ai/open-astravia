import { useCallback, useRef } from "react";

/**
 * `compositionend` 与随后那次 `keydown` 的先后顺序各引擎不一致：用输入法回车确认
 * 候选词时，确认键有时落在 `isComposing` 已经为 false 之后，于是被当成「提交」。
 * 用 compositionend 之后的一小段时间兜底，这段窗口内的按键一律交还给输入法。
 */
const COMPOSITION_SETTLE_MS = 80;

export interface ImeCompositionKeyEvent {
	nativeEvent: { isComposing?: boolean };
	/** 229 = IME 正在处理这个按键（Chromium 在部分输入法上用它代替 isComposing）。 */
	keyCode?: number;
}

export interface ImeCompositionGuard {
	/**
	 * 该按键属于输入法组合输入（含刚确认候选词的那一瞬），调用方应原样放行。
	 *
	 * 带 80ms 的「刚确认完」窗口：适合文本输入框——那里的回车是发送，宁可让用户再按一次，
	 * 也不能把半句输入法候选当成整条消息发出去。
	 */
	shouldIgnoreKey(event: ImeCompositionKeyEvent): boolean;
	/**
	 * 只在「此刻真的在组合输入」时返回 true，不带上屏后的时间窗口。
	 *
	 * 适合重命名这类「回车必须可靠提交」的输入框：用户打完中文马上回车是最常见的操作，
	 * 80ms 窗口会把这一下吃掉，表现为回车没反应；上屏本身已经由 keyCode/isComposing 识别，
	 * 不需要再靠时间窗口兜底。
	 */
	isComposing(event: ImeCompositionKeyEvent): boolean;
	onCompositionStart(): void;
	onCompositionEnd(): void;
}

/**
 * 输入框上的回车提交必须避开输入法候选词确认，否则中文/日文等组合输入会被截成半成品。
 */
export function useImeCompositionGuard(): ImeCompositionGuard {
	const composingRef = useRef(false);
	const composedAtRef = useRef(0);

	const onCompositionStart = useCallback(() => {
		composingRef.current = true;
	}, []);

	const onCompositionEnd = useCallback(() => {
		composingRef.current = false;
		composedAtRef.current = Date.now();
	}, []);

	const isComposing = useCallback(
		(event: ImeCompositionKeyEvent) =>
			composingRef.current || event.nativeEvent.isComposing === true || event.keyCode === 229,
		[],
	);

	const shouldIgnoreKey = useCallback(
		(event: ImeCompositionKeyEvent) => {
			if (isComposing(event)) return true;
			return Date.now() - composedAtRef.current < COMPOSITION_SETTLE_MS;
		},
		[isComposing],
	);

	return { shouldIgnoreKey, isComposing, onCompositionStart, onCompositionEnd };
}
