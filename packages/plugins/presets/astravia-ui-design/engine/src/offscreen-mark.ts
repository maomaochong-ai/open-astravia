/**
 * 离屏截图窗口在地址上带的标记：引擎据此知道这个页面没人在看、只为出图（见 main.tsx）。
 *
 * 这个模块在 import 时不能有副作用：画布侧（插件 UI）也直接 import 它，跟 routes.ts 一样。
 */
export const OFFSCREEN_PARAM = "astravia-design-offscreen";

/**
 * 这个页面是不是离屏截图窗口。地址上带着标记就把它抹掉（路由和页面自己看到的地址跟画布
 * iframe 里的一样干净），并记在窗口名上：页面自己整页重载（HMR）时地址上已经没有标记，
 * 窗口名在同一个窗口里重载后还在。
 */
export function consumeOffscreenMark(target: { location: Location; history: History; name: string }): boolean {
	const url = new URL(target.location.href);
	if (url.searchParams.has(OFFSCREEN_PARAM)) {
		url.searchParams.delete(OFFSCREEN_PARAM);
		target.history.replaceState(target.history.state, "", `${url.pathname}${url.search}${url.hash}`);
		target.name = OFFSCREEN_PARAM;
	}
	return target.name === OFFSCREEN_PARAM;
}
