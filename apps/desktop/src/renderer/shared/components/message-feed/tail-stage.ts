/**
 * 消息流末尾的「舞台」：正文一次长出一整行，但画面上的总高度由 tail-climb 平滑推进。两者的差（落后量）
 * 在这里抹平——正文底部先收起这么多、慢慢露出，正文后面的一切（「正在回复」、操作栏、页脚）上移同样多。
 * 于是满一屏后标签钉在原处，不满一屏时匀速下移，都不会随每一行跳动。只改 transform 与裁剪，不触发排版。
 */
export const MESSAGE_FEED_LIST_SELECTOR = '[data-message-feed-layout-part="list"]';
const FOOTER_SELECTOR = '[data-message-feed-part="footer"]';
/** 正在增长的正文；同一行里排在它后面的一切一起上移。 */
export const TAIL_CONTENT_ATTRIBUTE = "data-tail-content";

/** 新行从这么高的一段渐变里露出来，不会看到被拦腰切断的字。 */
const FEATHER_PX = 14;

/** 只收底边：宽表格会用负边距探出阅读栏，其余三边放开。 */
function hideBottom(element: HTMLElement, px: number): void {
	// 与 message-feed-fade.css 一致：Windows / Linux 上遮罩拖累滚动帧率，改用硬边裁切。
	if (document.documentElement.dataset.platform === "mac") {
		const feather = Math.min(FEATHER_PX, px);
		element.style.mask = `linear-gradient(to top, transparent ${px}px, black ${px + feather}px) no-clip`;
	} else {
		element.style.clipPath = `inset(-100vh -100vw ${px}px -100vw)`;
	}
}

function showAll(element: HTMLElement): void {
	element.style.removeProperty("mask");
	element.style.removeProperty("clip-path");
}

/** 上次停留的位置与新位置差不到这么多物理像素时留在原处：小数行高的误差不能让标签来回跳一像素。 */
const HOLD_DEVICE_PX = 0.75;

interface Shift {
	/** 当前写入的位移。 */
	readonly by: number;
	/** 画面上的位置（视口坐标，已对齐物理像素）。 */
	readonly at: number;
}

export interface TailStage {
	/** `lag` 可以是不足一像素的负数：滚动位置只能取整，停稳后仍要补上这点差。 */
	readonly apply: (scroller: HTMLElement, lag: number) => void;
	readonly clear: () => void;
}

/**
 * 内容总高度，量最后一块内容的底边：不满一屏时 scrollHeight 恒等于视口高度，满一屏时它又会取整，
 * 标签会随每一行的小数行高抖动。
 */
export function measureExtent(scroller: HTMLElement): number {
	const last = scroller.firstElementChild?.lastElementChild;
	if (!last) return scroller.scrollHeight;
	return last.getBoundingClientRect().bottom - scroller.getBoundingClientRect().top + scroller.scrollTop;
}

export function createTailStage(): TailStage {
	let content: HTMLElement | null = null;
	let shifted = new Map<HTMLElement, Shift>();

	const clear = () => {
		if (content) showAll(content);
		for (const element of shifted.keys()) element.style.removeProperty("transform");
		content = null;
		shifted = new Map();
	};

	/**
	 * 行高带小数，元素的排版位置每多一行就换一个小数部分；浏览器绘制时先把它取整、再叠加位移，
	 * 位移也带小数的话两者合不拢，标签会抖一像素、边缘时虚时实。所以按取整后的位置算出整像素位移。
	 */
	const shiftFor = (element: HTMLElement, offset: number): Shift => {
		const ratio = window.devicePixelRatio || 1;
		const snap = (value: number) => Math.round(value * ratio) / ratio;
		const previous = shifted.get(element);
		const base = element.getBoundingClientRect().top - (previous?.by ?? 0);
		const wanted = base - offset;
		const at = previous && Math.abs(wanted - previous.at) * ratio < HOLD_DEVICE_PX ? previous.at : snap(wanted);
		return { by: at - snap(base), at };
	};

	return {
		clear,
		apply(scroller, lag) {
			const row = scroller.querySelector(MESSAGE_FEED_LIST_SELECTOR)?.lastElementChild;
			const next = lag !== 0 ? row?.querySelector<HTMLElement>(`[${TAIL_CONTENT_ATTRIBUTE}]`) : null;
			// 最后一条不是回复（刚发出的消息）时没有可收起的正文，页脚也不能上移去盖住它。
			const offset = next ? Math.min(lag, next.offsetHeight) : 0;
			if (!next || offset === 0) {
				clear();
				return;
			}
			const targets: HTMLElement[] = [];
			for (let node: Element | null = next; node && node !== row; node = node.parentElement) {
				for (let sibling = node.nextElementSibling; sibling; sibling = sibling.nextElementSibling) {
					if (sibling instanceof HTMLElement) targets.push(sibling);
				}
			}
			const footer = scroller.querySelector<HTMLElement>(FOOTER_SELECTOR);
			if (footer) targets.push(footer);
			// 先全部量完再写，避免逐个触发排版。
			const shifts = new Map(targets.map((element) => [element, shiftFor(element, offset)]));
			if (content && next !== content) showAll(content);
			for (const element of shifted.keys()) if (!shifts.has(element)) element.style.removeProperty("transform");
			content = next;
			shifted = shifts;
			if (offset > 0) hideBottom(next, offset);
			else showAll(next);
			for (const [element, { by }] of shifts) element.style.transform = `translateY(${by}px)`;
		},
	};
}
