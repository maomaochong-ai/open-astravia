import { type ReactNode, useEffect, useState } from "react";
import { createPortal } from "react-dom";

/** 等设置页切换动画走完再开始，别和进场抢帧。 */
const START_DELAY_MS = 500;
/** 画面留够几帧，GPU 才真的把它画过一遍。 */
const HOLD_MS = 400;

/** 本次启动已经预热过的舞台；着色器编译结果留在 GPU 进程里，画过一次就够。 */
const warmed = new Set<string>();
/** 几个舞台排队预热，一次只画一个，把停顿拆小。 */
let queue: Promise<void> = Promise.resolve();

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const idle = () => new Promise<void>((resolve) => requestIdleCallback(() => resolve(), { timeout: 2000 }));

/**
 * 舞台预热：趁页面空闲，把舞台里的卡片以几乎全透明的方式画一遍再撤掉。
 *
 * 卡片用到的渐变、遮罩、图片各要一套 GPU 着色器，安装或更新后第一次画时现编译，
 * 实测首次打开舞台会卡住约 0.5 秒。提前画过，点开时就只剩正常的淡入。
 *
 * 透明度不能写 0、也不能挪到屏幕外：那样 Chromium 会直接跳过绘制，预热就落空了。
 */
export function StageWarmup({ children, id }: { children: ReactNode; id: string }): JSX.Element | null {
	const [painting, setPainting] = useState(false);

	useEffect(() => {
		if (warmed.has(id) || typeof requestIdleCallback === "undefined") return;
		let cancelled = false;
		queue = queue.then(async () => {
			if (cancelled) return;
			await wait(START_DELAY_MS);
			await idle();
			if (cancelled) return;
			setPainting(true);
			await wait(HOLD_MS);
			if (cancelled) return;
			warmed.add(id);
			setPainting(false);
		});
		return () => {
			cancelled = true;
			setPainting(false);
		};
	}, [id]);

	if (!painting) return null;
	return createPortal(
		<div
			aria-hidden
			inert
			data-stage-warmup={id}
			className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center overflow-hidden px-8 opacity-[0.002] will-change-[opacity]"
		>
			{children}
		</div>,
		document.body,
	);
}
