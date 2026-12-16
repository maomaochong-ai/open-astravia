/**
 * 离屏窗口复用时的切帧脚本（framePrepareScript）必须在两种情况下都能亮起
 * `__astraviaDesignPainted`：
 *
 * - 窗口正显示别的帧：发 show-frame，引擎切路由、React 提交后由 FramePainted 写回；
 * - 窗口已经在这一帧：切到同一路径时路由元素引用不变，React 直接跳过渲染，
 *   FramePainted 不会再跑。脚本若照样清空标记再干等，就只能耗到宿主超时
 *   （整份素材导出因此每帧白等 60s）。这时脚本得自己等一帧绘制后写回标记。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	FRAME_READY_EXPRESSION,
	framePrepareScript,
	rearmOnReload,
	tilePrepareScript,
	tileReadyExpression,
} from "../src/canvas/offscreen-raster";

type PageWindow = Window & { __astraviaDesignPainted?: string | null; __astraviaDesignBooted?: boolean };

let posted: unknown[];
let frames: FrameRequestCallback[];

function flushFrames(): void {
	const pending = frames;
	frames = [];
	for (const callback of pending) callback(0);
}

async function settle(): Promise<void> {
	for (let round = 0; round < 4; round += 1) {
		flushFrames();
		await Promise.resolve();
		await Promise.resolve();
	}
}

beforeEach(() => {
	posted = [];
	frames = [];
	vi.spyOn(window, "postMessage").mockImplementation((message: unknown) => {
		posted.push(message);
	});
	vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback: FrameRequestCallback) => {
		frames.push(callback);
		return frames.length;
	});
	Object.defineProperty(document, "fonts", { configurable: true, value: { ready: Promise.resolve() } });
	// 复用中的窗口：引擎早已落定。冷启动的用例自己把它关掉。
	(window as PageWindow).__astraviaDesignBooted = true;
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	(window as PageWindow).__astraviaDesignPainted = undefined;
	(window as PageWindow).__astraviaDesignBooted = undefined;
	(window as Window & { __astraviaDesignNavFrom?: string }).__astraviaDesignNavFrom = undefined;
	document.getElementById("astravia-design-raster-tile")?.remove();
});

function run(script: string): void {
	// 与宿主 executeJavaScript 一样：在页面全局作用域里求值。
	new Function(script)();
}

it("re-arms the painted marker by itself when the window already shows that frame", async () => {
	window.history.replaceState(null, "", "/login");
	(window as PageWindow).__astraviaDesignPainted = "login";
	run(framePrepareScript("login"));

	// 不能立刻命中旧值：本轮的布局（可能刚改过视口尺寸）还没画出来。
	expect((window as PageWindow).__astraviaDesignPainted).toBeNull();
	// 同一路径不会触发 React 提交，所以也不该指望引擎——不发 show-frame。
	expect(posted).toEqual([]);

	await settle();
	expect((window as PageWindow).__astraviaDesignPainted).toBe("login");
});

it("navigates and leaves the marker to the engine when the window shows another frame", async () => {
	window.history.replaceState(null, "", "/cart");
	(window as PageWindow).__astraviaDesignPainted = "cart";
	run(framePrepareScript('detail"quoted'));

	expect((window as PageWindow).__astraviaDesignPainted).toBeNull();
	expect(posted).toEqual([{ astraviaDesign: true, type: "show-frame", id: 'detail"quoted' }]);

	// 标记由引擎在新路由画完后写回，脚本自己不能抢先写——那样会截到上一帧的画面。
	await settle();
	expect((window as PageWindow).__astraviaDesignPainted).toBeNull();
});

it("re-arms by the address bar even when a timed-out capture left the marker cleared", async () => {
	window.history.replaceState(null, "", "/login");
	(window as PageWindow).__astraviaDesignPainted = null;
	run(framePrepareScript("login"));
	expect(posted).toEqual([]);
	await settle();
	expect((window as PageWindow).__astraviaDesignPainted).toBe("login");
});

it("does not mistake the previous frame's late paint for the target before navigation lands", () => {
	window.history.replaceState({ key: "k-cart" }, "", "/cart");
	(window as PageWindow).__astraviaDesignPainted = "cart";
	run(framePrepareScript("detail"));
	const ready = (): boolean => new Function(`return (${FRAME_READY_EXPRESSION});`)() as boolean;

	// show-frame 还没被处理：地址仍是 /cart，上一帧迟到的标记落下来。
	(window as PageWindow).__astraviaDesignPainted = "cart";
	expect(ready()).toBe(false);

	// 引擎切了路由（新的历史 key），目标帧画完。
	window.history.pushState({ key: "k-detail" }, "", "/detail");
	(window as PageWindow).__astraviaDesignPainted = "detail";
	expect(ready()).toBe(true);
});

describe("cold capture window", () => {
	/**
	 * 新开的离屏窗口加载根地址后，宿主立刻执行准备脚本，引擎这时还没渲染。没有 index.tsx
	 * 的设计稿，首页随后 `<Navigate replace>` 到第一帧。切帧若抢在前面发出，就会被这次
	 * 重定向盖掉，而地址、历史 key、绘制标记都对得上——Frame3 的位图截成了 Frame1。
	 */
	const ready = (): boolean => new Function(`return (${FRAME_READY_EXPRESSION});`)() as boolean;

	beforeEach(() => {
		// rAF 留给外层的手动驱动（settle），只接管等待引擎用的计时器。
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
		(window as PageWindow).__astraviaDesignBooted = undefined;
		window.history.replaceState(null, "", "/");
	});

	it("waits for the home redirect before switching frames, and never reports the redirect target as ready", () => {
		run(framePrepareScript("Frame3"));
		expect(posted).toEqual([]);

		// 引擎渲染完首页、重定向到第一帧并画完：这一刻以前会被当成 Frame3 就绪。
		window.history.replaceState({ key: "k-frame1" }, "", "/Frame1");
		(window as PageWindow).__astraviaDesignPainted = "Frame1";
		expect(ready()).toBe(false);

		(window as PageWindow).__astraviaDesignBooted = true;
		vi.advanceTimersByTime(20);
		expect(posted).toEqual([{ astraviaDesign: true, type: "show-frame", id: "Frame3" }]);
		expect(ready()).toBe(false);

		window.history.pushState({ key: "k-frame3" }, "", "/Frame3");
		(window as PageWindow).__astraviaDesignPainted = "Frame3";
		expect(ready()).toBe(true);
	});

	it("re-arms instead of navigating when the home redirect lands on the requested frame", async () => {
		run(framePrepareScript("Frame1"));
		window.history.replaceState({ key: "k-frame1" }, "", "/Frame1");
		(window as PageWindow).__astraviaDesignPainted = "Frame1";
		(window as PageWindow).__astraviaDesignBooted = true;
		vi.advanceTimersByTime(20);

		expect(posted).toEqual([]);
		expect((window as PageWindow).__astraviaDesignPainted).toBeNull();
		await settle();
		expect(ready()).toBe(true);
	});

	it("falls back to switching anyway on an engine that never raises the boot marker", () => {
		run(framePrepareScript("Frame3"));
		vi.advanceTimersByTime(2_900);
		expect(posted).toEqual([]);
		vi.advanceTimersByTime(200);
		expect(posted).toEqual([{ astraviaDesign: true, type: "show-frame", id: "Frame3" }]);
	});

	it("drops a wait left over from an earlier timed-out capture so two switches never interleave", () => {
		run(framePrepareScript("Frame2"));
		run(framePrepareScript("Frame3"));
		(window as PageWindow).__astraviaDesignBooted = true;
		vi.advanceTimersByTime(20);
		expect(posted).toEqual([{ astraviaDesign: true, type: "show-frame", id: "Frame3" }]);
	});
});

describe("page reloaded while waiting", () => {
	/**
	 * 截图等就绪的过程中页面整页重载（引擎首次加载时 Vite 预构建出新依赖会 reload），
	 * 准备脚本留在 window 上的状态全没了，首页又重定向到第一帧并画完。就绪表达式只比对
	 * 「地址 = 标记」，于是把第一帧当成目标帧放行——复制到的是另一张画面。
	 */
	function reload(path: string, painted: string): void {
		const page = window as PageWindow & { __astraviaDesignNavFrom?: string | null; __astraviaDesignPrepareToken?: unknown };
		page.__astraviaDesignNavFrom = undefined;
		page.__astraviaDesignPrepareToken = undefined;
		window.history.replaceState({ key: `k-${painted}` }, "", path);
		page.__astraviaDesignPainted = painted;
	}

	afterEach(() => {
		(window as Window & { __astraviaDesignPrepareToken?: unknown }).__astraviaDesignPrepareToken = undefined;
	});

	it("re-runs the switch instead of accepting the frame the reload landed on", () => {
		const prepare = framePrepareScript("Frame3");
		const ready = (): boolean => new Function(`return (${rearmOnReload(prepare, FRAME_READY_EXPRESSION)});`)() as boolean;
		window.history.replaceState({ key: "k-frame1" }, "", "/Frame1");
		(window as PageWindow).__astraviaDesignPainted = "Frame1";
		run(prepare);
		expect(posted).toEqual([{ astraviaDesign: true, type: "show-frame", id: "Frame3" }]);

		reload("/Frame1", "Frame1");
		expect(ready()).toBe(false);
		// 重载后的页面重新收到切帧。
		expect(posted).toEqual([
			{ astraviaDesign: true, type: "show-frame", id: "Frame3" },
			{ astraviaDesign: true, type: "show-frame", id: "Frame3" },
		]);
		expect(ready()).toBe(false);

		window.history.pushState({ key: "k-frame3" }, "", "/Frame3");
		(window as PageWindow).__astraviaDesignPainted = "Frame3";
		expect(ready()).toBe(true);
	});
});

describe("frame ready expression", () => {
	function ready(): boolean {
		return new Function(`return (${FRAME_READY_EXPRESSION});`)() as boolean;
	}

	function showing(path: string, painted: string | null): void {
		window.history.replaceState(null, "", path);
		(window as PageWindow).__astraviaDesignPainted = painted;
	}

	it("is ready once the frame the address bar shows has painted", () => {
		showing("/detail", "detail");
		expect(ready()).toBe(true);
		showing("/", "index");
		expect(ready()).toBe(true);
		// 非 ASCII 的 frame id 在地址栏里是百分号编码的。
		showing(`/${encodeURIComponent("会议详情")}`, "会议详情");
		expect(ready()).toBe(true);
	});

	it("accepts a frame that redirects on mount instead of waiting for its own id forever", () => {
		// 截 index：它挂载后立刻 navigate("/welcome-ongoing")，写回的标记是跳转后那一帧。
		// 以前只认 `__astraviaDesignPainted === "index"`，每次都耗满宿主超时。
		showing("/welcome-ongoing", "welcome-ongoing");
		expect(ready()).toBe(true);
	});

	it("is not ready on a stale marker from the previous frame or before any paint", () => {
		// 切帧时地址已经同步换成目标，上一帧迟到的标记和地址对不上。
		showing("/detail", "cart");
		expect(ready()).toBe(false);
		showing("/detail", null);
		expect(ready()).toBe(false);
	});

	it("still waits for images to finish decoding", () => {
		showing("/detail", "detail");
		const image = document.createElement("img");
		Object.defineProperty(image, "complete", { configurable: true, value: false });
		document.body.appendChild(image);
		expect(ready()).toBe(false);
		image.remove();
	});
});

describe("canvas tile", () => {
	const frame = { width: 1440, height: 38_800 };
	const tile = { x: 0, y: 19_400, width: 1440, height: 3880 };
	const ready = (): boolean => new Function(`return (${tileReadyExpression(tile)});`)() as boolean;

	it("moves the tile into view by translating a root sized to the frame, never by scrolling", async () => {
		const scrolls: unknown[] = [];
		vi.spyOn(window, "scrollTo").mockImplementation((...args: unknown[]) => {
			scrolls.push(args);
		});
		window.history.replaceState(null, "", "/tall");
		run(tilePrepareScript("tall", frame, tile));
		const css = document.getElementById("astravia-design-raster-tile")?.textContent ?? "";
		// 确切的尺寸（h-full 按 frame 高度解析），不是只给下限。
		expect(css).toContain("width:1440px !important");
		expect(css).toContain("height:38800px !important");
		expect(css).toContain("transform:translate(0px,-19400px) !important");
		expect(css).toContain("scrollbar-width:none");
		expect(ready()).toBe(false);

		await settle();
		expect(ready()).toBe(true);
		// 滚动停在原点：sticky 留在文档流里，fixed 落在 frame 坐标上，每块不再各画一遍。
		expect(scrolls).toEqual([]);
		expect(window.scrollY).toBe(0);
	});

	it("is not ready for another tile of the same frame", async () => {
		window.history.replaceState(null, "", "/tall");
		run(tilePrepareScript("tall", frame, { ...tile, y: 0 }));
		await settle();
		expect(ready()).toBe(false);
	});

	it("moves on to the next tile of an already painted frame after one paint, without re-painting the frame", async () => {
		window.history.replaceState(null, "", "/tall");
		run(tilePrepareScript("tall", frame, { ...tile, y: 0 }));
		await settle();
		run(tilePrepareScript("tall", frame, tile, true));
		expect(ready()).toBe(false);
		await Promise.resolve();
		flushFrames();
		expect(ready()).toBe(true);
		expect(posted).toEqual([]);
	});

	it("hands the window back unpositioned to a whole-frame capture that cuts in between two tiles", async () => {
		window.history.replaceState(null, "", "/tall");
		run(tilePrepareScript("tall", frame, tile));
		await settle();
		expect(document.getElementById("astravia-design-raster-tile")).not.toBeNull();

		run(framePrepareScript("login"));
		expect(document.getElementById("astravia-design-raster-tile")).toBeNull();
		expect(ready()).toBe(false);
	});

	it("still switches frames for a continued tile when the window shows another frame", async () => {
		window.history.replaceState(null, "", "/other");
		(window as PageWindow).__astraviaDesignPainted = "other";
		run(tilePrepareScript("tall", frame, tile, true));
		await settle();
		expect(posted).toEqual([{ astraviaDesign: true, type: "show-frame", id: "tall" }]);
		expect(ready()).toBe(false);
	});
});
