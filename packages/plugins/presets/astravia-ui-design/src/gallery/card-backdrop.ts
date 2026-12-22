/**
 * 画廊卡片在没有封面图时的占位背景：多色、硬边分段的离散渐变。
 *
 * 颜色从固定调色板里按项目名稳定选取，同一个项目每次打开颜色不变；
 * 项目 theme.css 给出的主色优先作为第一段，其余段落补齐成四色。
 */
const FALLBACK_COLORS = [
	"#4f6bff",
	"#7c5cff",
	"#c44dff",
	"#ff5c8a",
	"#ff8a4c",
	"#ffc247",
	"#5ecf8a",
	"#3ec6d8",
];

function hashSeed(value: string): number {
	let hash = 0;
	for (let index = 0; index < value.length; index += 1) {
		hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
	}
	return hash;
}

/** 生成 0%→100% 四段硬边切换的线性渐变（不柔和过渡）。 */
export function fallbackPreviewBackground(seed: string, accent?: string | null): string {
	const start = hashSeed(seed) % FALLBACK_COLORS.length;
	const colors = [0, 2, 4, 6].map((offset, index) => {
		if (index === 0 && accent) return accent;
		return FALLBACK_COLORS[(start + offset) % FALLBACK_COLORS.length];
	});
	const stops: string[] = [];
	for (let index = 0; index < colors.length; index += 1) {
		const color = colors[index];
		const from = index * 25;
		const to = (index + 1) * 25;
		stops.push(`${color} ${from}%`, `${color} ${to}%`);
	}
	return `linear-gradient(135deg, ${stops.join(", ")})`;
}
