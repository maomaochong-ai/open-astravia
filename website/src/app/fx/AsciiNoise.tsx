import { useEffect, useRef } from "react";

/**
 * ASCII 底纹：橙色信号区上那一层字符噪点。
 *
 * 参考站的做法是 canvas 一次性画满随机字符，再用 `mask-image` 让上下两端淡出，
 * 于是它读起来像一条横向的旧终端纹理，而不是一屏可读文字。采样两次得到的是同一张图，
 * 说明它是静态的——这里也画一次就停，不做逐帧重绘。
 *
 * 字符集只取等宽里笔画最轻的一批（. : ; ' ` | - _），密度越大越像纸纹而不是字。
 */
const GLYPHS = ".:;'`|-_~,^";
const ROW_HEIGHT = 13;
const COL_WIDTH = 6.4;

export function AsciiNoise({
	className,
	/** 0–1：每格出现字符的概率 */
	fill = 0.42,
	opacity = 0.5,
}: {
	className?: string;
	fill?: number;
	opacity?: number;
}) {
	const ref = useRef<HTMLCanvasElement | null>(null);

	useEffect(() => {
		const canvas = ref.current;
		if (!canvas) return;
		const ctx = canvas.getContext("2d");
		if (!ctx) return;

		const dpr = Math.min(window.devicePixelRatio || 1, 2);
		let drawn = "";

		const paint = () => {
			const box = canvas.getBoundingClientRect();
			const w = Math.max(1, box.width);
			const h = Math.max(1, box.height);
			canvas.width = Math.round(w * dpr);
			canvas.height = Math.round(h * dpr);
			ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
			ctx.clearRect(0, 0, w, h);

			ctx.font = `500 ${ROW_HEIGHT - 3}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
			ctx.textBaseline = "top";

			// canvas 不认识 color-mix()：先把元素上算好的颜色解成 rgb，再按需拼 alpha
			const base = getComputedStyle(canvas).color.match(/[\d.]+/g)?.map(Number) ?? [255, 90, 42];
			const [cr, cg, cb] = base;

			const rows = Math.ceil(h / ROW_HEIGHT);
			const cols = Math.ceil(w / COL_WIDTH);

			for (let r = 0; r < rows; r++) {
				// 逐行给一个整体浓度：出现几道明显的实带与几道空白，比均匀噪点更像参考站
				const band = (Math.sin(r * 0.7) + 1) / 2;
				const rowFill = fill * (0.35 + band * 0.9);
				for (let c = 0; c < cols; c++) {
					if (Math.random() > rowFill) continue;
					const ch = GLYPHS[(Math.random() * GLYPHS.length) | 0];
					ctx.fillStyle = `rgba(${cr}, ${cg}, ${cb}, ${((0.25 + Math.random() * 0.75) * opacity).toFixed(3)})`;
					ctx.fillText(ch, c * COL_WIDTH, r * ROW_HEIGHT);
				}
			}
			drawn = `${Math.round(w)}x${Math.round(h)}`;
		};

		paint();

		let timer = 0;
		const onResize = () => {
			const next = `${Math.round(canvas.getBoundingClientRect().width)}x${Math.round(
				canvas.getBoundingClientRect().height,
			)}`;
			// 只在尺寸真的变了才重画：滚动触发的 resize 不该让噪点一直在跳
			if (next === drawn) return;
			clearTimeout(timer);
			timer = window.setTimeout(paint, 160);
		};
		window.addEventListener("resize", onResize);
		return () => {
			window.removeEventListener("resize", onResize);
			clearTimeout(timer);
		};
	}, [fill, opacity]);

	return <canvas ref={ref} className={className} aria-hidden="true" />;
}
