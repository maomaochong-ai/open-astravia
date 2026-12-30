/**
 * 拖动宽度时锁住昂贵的内容。
 *
 * 分隔条两边的外壳（边框、顶栏、标签栏、输入框）每帧照常跟着变宽；标了 `data-resize-pin` 的内容
 * 则保持按下时的宽度并独立成层，由外壳裁切。重绘与重新光栅化是拖动时最大的开销，内容宽度不变就都省掉了。
 * 停顿或松手时放开，内容按真实宽度重排一次。
 *
 * 被锁的元素要放在纵向 flex 容器里（只锁交叉轴的宽度，不影响高度分配），且外层负责裁切。
 */
export const RESIZE_PIN_ATTRIBUTE = "data-resize-pin";

/** `start`：贴住容器左缘。`reading`：里面是居中的阅读栏，容器变宽变窄时跟着移动到真实重排后的位置。 */
export type ResizePinMode = "start" | "reading";

/** 阅读栏的最大宽度，与消息列表的 `max-w-3xl` 一致。 */
const READING_COLUMN_REM = 48;

const PINNED_PROPERTIES = ["width", "align-self", "margin-left", "will-change"] as const;

function readingMargin(element: HTMLElement, width: number): string {
	const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
	// 滚动条两侧的预留槽位也占宽度，阅读栏在它们之间居中。
	const column = READING_COLUMN_REM * rem + (width - element.clientWidth);
	const origin = Math.max(0, (width - column) / 2);
	return `calc(max(0px, (100% - ${column}px) / 2) - ${origin}px)`;
}

/** 锁住当前页面里所有可见的标记元素；没有可锁的返回 null，否则返回放开它们的函数。 */
export function pinResizeContent(): (() => void) | null {
	const pins = [...document.querySelectorAll<HTMLElement>(`[${RESIZE_PIN_ATTRIBUTE}]`)]
		.map((element) => ({ element, width: element.offsetWidth }))
		.filter(({ width }) => width > 0)
		// 先量完再写，避免逐个触发重排。
		.map(({ element, width }) => ({
			element,
			width,
			marginLeft: element.getAttribute(RESIZE_PIN_ATTRIBUTE) === "reading" ? readingMargin(element, width) : "0px",
			previous: PINNED_PROPERTIES.map((name) => [name, element.style.getPropertyValue(name)] as const),
		}));
	if (pins.length === 0) return null;
	for (const { element, width, marginLeft } of pins) {
		element.style.setProperty("width", `${width}px`);
		element.style.setProperty("align-self", "flex-start");
		element.style.setProperty("margin-left", marginLeft);
		element.style.setProperty("will-change", "transform");
	}
	return () => {
		for (const { element, previous } of pins) {
			for (const [name, value] of previous) {
				if (value) element.style.setProperty(name, value);
				else element.style.removeProperty(name);
			}
		}
	};
}
