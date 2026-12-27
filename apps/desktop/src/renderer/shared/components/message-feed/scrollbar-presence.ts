/** 与 message-feed-fade.css 的 --message-feed-scrollbar-gutter 一致。 */
const TRACK_WIDTH_PX = 10;
const ATTRIBUTE = "data-scrollbar";

/**
 * 会话滚动条随指针变化（样式与过渡见 message-feed-fade.css）：
 * 指针离开应用时隐藏（`hidden`），移到整条轨道上时变粗变实（`active`），其余时候是一条淡淡的细线。
 *
 * 轨道悬停要靠脚本判断：`::-webkit-scrollbar:hover` 只作用在滚动条自己身上，带不动过渡。
 */
export function attachScrollbarPresence(scroller: HTMLElement): () => void {
	const root = document.documentElement;
	let inside = root.matches(":hover");
	let onTrack = false;
	const render = () => {
		if (!inside) scroller.setAttribute(ATTRIBUTE, "hidden");
		else if (onTrack) scroller.setAttribute(ATTRIBUTE, "active");
		else scroller.removeAttribute(ATTRIBUTE);
	};
	const update = (nextInside: boolean, nextOnTrack: boolean) => {
		if (nextInside === inside && nextOnTrack === onTrack) return;
		inside = nextInside;
		onTrack = nextOnTrack;
		render();
	};
	// 按着键时保持原样：拖动滑块常会滑出轨道甚至窗口。
	const onMove = (event: PointerEvent) => {
		if (event.buttons !== 0) return;
		// 指在滚动条上时事件目标就是滚动容器自己；浮在上面的按钮、正文都有各自的目标。
		const track =
			event.target === scroller && scroller.getBoundingClientRect().right - event.clientX <= TRACK_WIDTH_PX;
		update(true, track);
	};
	const onLeave = (event: MouseEvent) => {
		if (event.buttons === 0) update(false, false);
	};
	const onUp = (event: PointerEvent) => {
		const { clientX: x, clientY: y } = event;
		if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) update(false, false);
	};
	render();
	window.addEventListener("pointermove", onMove, { passive: true });
	window.addEventListener("pointerup", onUp, { passive: true });
	root.addEventListener("mouseleave", onLeave);
	return () => {
		window.removeEventListener("pointermove", onMove);
		window.removeEventListener("pointerup", onUp);
		root.removeEventListener("mouseleave", onLeave);
		scroller.removeAttribute(ATTRIBUTE);
	};
}
