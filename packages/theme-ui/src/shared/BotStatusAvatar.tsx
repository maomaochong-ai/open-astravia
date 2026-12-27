import type { JSX } from "react";
import { useEffect, useRef } from "react";
import { playTransition } from "./streaming-motion";

/** 回复进行中正在做的事；头像用不同的眼神与小动作表达。 */
export type BotActivity = "waiting" | "thinking" | "tool" | "writing";

const FIRST_GESTURE_MS = 700;
/** 动作之间留空档：静止时不出帧，毛玻璃窗口不必一直整窗重合成。 */
const GESTURE_INTERVAL_MS = 2200;

/** 常驻的眼神，切换状态时平滑移过去。 */
const GAZE: Record<BotActivity, string> = {
	waiting: "translate(0, 0)",
	thinking: "translate(1px, -2px)",
	tool: "translate(0, 1.5px)",
	writing: "translate(-1.5px, 1px)",
};

interface Gesture {
	readonly part: "head" | "eyes";
	readonly keyframes: Keyframe[];
	readonly duration: number;
}

const BLINK: Gesture = {
	part: "eyes",
	keyframes: [{ transform: "scaleY(1)" }, { transform: "scaleY(0.1)" }, { transform: "scaleY(1)" }],
	duration: 260,
};

/** 每种状态的动作轮流播。 */
const GESTURES: Record<BotActivity, readonly Gesture[]> = {
	waiting: [
		BLINK,
		{
			part: "eyes",
			keyframes: [
				{ transform: "translateX(0)" },
				{ transform: "translateX(-2px)", offset: 0.25 },
				{ transform: "translateX(-2px)", offset: 0.4 },
				{ transform: "translateX(2px)", offset: 0.65 },
				{ transform: "translateX(2px)", offset: 0.8 },
				{ transform: "translateX(0)" },
			],
			duration: 1000,
		},
	],
	// 歪头想一想。
	thinking: [
		{
			part: "head",
			keyframes: [
				{ transform: "rotate(0)" },
				{ transform: "rotate(9deg)", offset: 0.3 },
				{ transform: "rotate(9deg)", offset: 0.65 },
				{ transform: "rotate(0)" },
			],
			duration: 1000,
		},
		BLINK,
	],
	// 低头忙活，轻跳两下。
	tool: [
		{
			part: "head",
			keyframes: [
				{ transform: "translateY(0)" },
				{ transform: "translateY(-3px)", offset: 0.25 },
				{ transform: "translateY(0)", offset: 0.5 },
				{ transform: "translateY(-1.5px)", offset: 0.75 },
				{ transform: "translateY(0)" },
			],
			duration: 640,
		},
	],
	// 视线从左扫到右，像在跟着写。
	writing: [
		{
			part: "eyes",
			keyframes: [
				{ transform: "translateX(0)" },
				{ transform: "translateX(3px)", offset: 0.75 },
				{ transform: "translateX(0)" },
			],
			duration: 1100,
		},
		BLINK,
	],
};

/** 「正在回复」旁的小头像：状态变了换眼神，隔一会儿做一个小动作。 */
export function BotStatusAvatar({ activity }: { readonly activity: BotActivity }): JSX.Element {
	const headRef = useRef<HTMLSpanElement>(null);
	const eyesRef = useRef<HTMLSpanElement>(null);
	// 计时器不随状态重置：工具一个接一个很快时，动作也能照常轮到。
	const activityRef = useRef(activity);
	activityRef.current = activity;

	useEffect(() => {
		let turn = 0;
		let timer = 0;
		let animation: Animation | null = null;
		const play = () => {
			timer = window.setTimeout(play, GESTURE_INTERVAL_MS);
			// 窗口不在前台时不动，与其他进行中指示器一致。
			if (!document.hasFocus()) return;
			const gestures = GESTURES[activityRef.current];
			const gesture = gestures[turn % gestures.length];
			turn += 1;
			if (!gesture) return;
			animation = playTransition(gesture.part === "head" ? headRef.current : eyesRef.current, gesture.keyframes, {
				duration: gesture.duration,
				easing: "ease-in-out",
			});
		};
		timer = window.setTimeout(play, FIRST_GESTURE_MS);
		return () => {
			window.clearTimeout(timer);
			animation?.cancel();
		};
	}, []);

	return (
		<span
			ref={headRef}
			aria-hidden="true"
			data-activity={activity}
			className="flex h-4 w-4 shrink-0 will-change-transform items-center justify-center rounded-[5px] bg-gradient-to-br from-primary to-primary/85"
		>
			<span
				className="transition-transform duration-300 ease-out motion-reduce:transition-none"
				style={{ transform: GAZE[activity] }}
			>
				<span ref={eyesRef} className="flex items-center gap-[2.5px]">
					<span className="bot-avatar-eye block h-[2.5px] w-[2.5px] rounded-full bg-white" />
					<span className="bot-avatar-eye block h-[2.5px] w-[2.5px] rounded-full bg-white" />
				</span>
			</span>
		</span>
	);
}
