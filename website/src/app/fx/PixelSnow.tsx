import { useEffect, useRef } from "react";

/**
 * 像素飘雪：3px 网格对齐的小方块、慢速下落 + 6px 正弦横摆，
 * 密度按画布面积 / 7000 计算，颜色取自 canvas 的 `color`。
 * 与参考站同一套算法（低分辨率像素雪，而不是抗锯齿的圆形颗粒）。
 *
 * 唯一的偏差：画布尺寸变化时重建粒子。参考站的画布是固定像素高的盒子，
 * 我们的插图高度跟着内容走，不重建会让雪落在画布外的区域。
 */
export function PixelSnow() {
	const ref = useRef<HTMLCanvasElement>(null);

	useEffect(() => {
		const canvas = ref.current;
		const ctx = canvas?.getContext("2d");
		if (!canvas || !ctx) return;

		type Flake = { x: number; y: number; size: number; speed: number; phase: number };

		let seed = 7;
		// 固定种子的线性同余随机数：每次加载的雪花分布一致
		const random = () => (seed = (16807 * seed) % 0x7fffffff) / 0x7fffffff;

		let width = 0;
		let height = 0;
		let flakes: Flake[] = [];

		const resize = () => {
			const w = canvas.offsetWidth;
			const h = canvas.offsetHeight;
			if (!w || !h) return;
			width = w;
			height = h;
			canvas.width = w;
			canvas.height = h;
			seed = 7;
			flakes = Array.from({ length: Math.round((w * h) / 7000) }, () => ({
				x: random() * w,
				y: random() * h,
				size: random() < 0.15 ? 6 : 3,
				speed: 0.25 + 0.6 * random(),
				phase: 6.28 * random(),
			}));
		};

		const draw = (time: number) => {
			ctx.clearRect(0, 0, width, height);
			ctx.fillStyle = getComputedStyle(canvas).color;
			for (const flake of flakes) {
				const x = flake.x + 6 * Math.sin(time / 1800 + flake.phase);
				// 3px 吸附：雪点永远落在同一套网格上，放大后不会出现半像素毛边
				ctx.fillRect(3 * Math.round(x / 3), 3 * Math.round(flake.y / 3), flake.size, flake.size);
			}
		};

		resize();
		draw(0);

		let frame = 0;
		const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
		if (!reduceMotion) {
			const tick = (time: number) => {
				for (const flake of flakes) {
					flake.y += flake.speed;
					if (flake.y > height) {
						flake.y = -6;
						flake.x = random() * width;
					}
				}
				draw(time);
				frame = requestAnimationFrame(tick);
			};
			frame = requestAnimationFrame(tick);
		}

		const observer = new ResizeObserver(() => {
			resize();
			draw(0);
		});
		observer.observe(canvas);

		return () => {
			cancelAnimationFrame(frame);
			observer.disconnect();
		};
	}, []);

	return <canvas ref={ref} className="scene__snow" aria-hidden="true" />;
}
