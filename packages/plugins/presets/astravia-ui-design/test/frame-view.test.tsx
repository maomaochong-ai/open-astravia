/**
 * 画框外壳：标题栏限宽、选中时的尺寸标签、还没画出来时的启动占位。
 *
 * 标题栏的宽度上限——缩小画布时相邻 frame 在屏幕上会靠得很近，标题不限宽就会横着
 * 叠到隔壁去（Figma 的做法是裁到 frame 自身宽度、超出的用省略号）。上限写在内联
 * style 里、用 --astravia-design-lscale 换算，缩放时不重渲染，所以这里断言的就是那条 calc。
 */
import { expect, it, vi } from "vitest";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

import { act } from "react";
import { createRoot } from "react-dom/client";
import type { BridgeHub } from "../src/canvas/bridge-client";
import type { FrameMenuItem } from "../src/canvas/FrameMenu";
import { FrameView } from "../src/canvas/FrameView";
import type { RasterStore } from "../src/canvas/raster/store";
import type { RasterView } from "../src/canvas/raster/view";
import { coveredRasters } from "./raster-fakes";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const radii: number[] = [];
const bridge = { register: () => {}, setRadius: (_id: string, radius: number) => radii.push(radius) } as unknown as BridgeHub;

function renderFrame(
	renaming: boolean,
	selected = false,
	rasters: RasterView | null = null,
	extra: {
		expanded?: boolean;
		menuItems?: FrameMenuItem[] | null;
		copying?: boolean;
		height?: number;
	} = {},
): { host: HTMLElement; label: HTMLElement; cleanup: () => void } {
	const host = document.createElement("div");
	document.body.appendChild(host);
	const root = createRoot(host);
	act(() => {
		root.render(
			<FrameView
				frame={{
					id: "home",
					file: "frames/home.tsx",
					title: "Home dynamics",
					x: 0,
					y: 0,
					width: 390,
					height: extra.height ?? 1046,
					meta: { width: 390, height: 844, title: "Home dynamics" },
					...(extra.expanded ? { expanded: true as const } : {}),
				}}
				port={1234}
				getZoom={() => 1}
				bridge={bridge}
				selected={selected}
				entered={false}
				interactive
				resizable={extra.menuItems !== undefined}
				menuItems={extra.menuItems ?? null}
				onMenuSlot={() => {}}
				mounted={false}
				live={false}
				parked={false}
				rasters={rasters}
				reloadNonce={0}
				paintTick={0}
				moveDelta={null}
				resizeRect={null}
				placement={null}
				activity={undefined}
				buildError={null}
				renaming={renaming}
				copying={extra.copying ?? false}
				onSelect={() => {}}
				onContextMenu={() => {}}
				onRenameStart={() => {}}
				onRenameCommit={() => {}}
				onRenameCancel={() => {}}
				onDragStart={() => {}}
				onDragDelta={() => {}}
				onDragEnd={() => {}}
				onRadiusCommit={() => {}}
			/>,
		);
	});
	const label = host.querySelector<HTMLElement>("[data-astravia-design-frame] > div");
	if (!label) throw new Error("title bar not rendered");
	return {
		host,
		label,
		cleanup: () => {
			act(() => root.unmount());
			host.remove();
		},
	};
}

it("clamps the title bar to the frame width and truncates the name", () => {
	const { label, cleanup } = renderFrame(false);
	// 390px / lscale：lscale 是 1/zoom，乘回缩放后正好是 frame 自身的宽度。
	expect(label.style.maxWidth).toBe("calc(390px / var(--astravia-design-lscale, 1))");
	const title = label.querySelector("button");
	expect(title?.className).toContain("truncate");
	// flex item 的 min-width 默认是 auto，不归零 truncate 不会生效。
	expect(title?.className).toContain("min-w-0");
	cleanup();
});

it("drops the clamp while renaming so the input is not cut off", () => {
	const { label, cleanup } = renderFrame(true);
	expect(label.style.maxWidth).toBe("");
	cleanup();
});

it("marks the title bar while a copy-as-image is still being produced", () => {
	const idle = renderFrame(false);
	expect(idle.label.textContent).not.toContain("canvas.frame.copyImage.copying");
	idle.cleanup();

	const copying = renderFrame(false, false, null, { copying: true });
	expect(copying.label.textContent).toContain("canvas.frame.copyImage.copying");
	copying.cleanup();
});

it("shows the size badge only while selected, under the frame", () => {
	const idle = renderFrame(false);
	expect(idle.host.textContent).not.toContain("390×1046");
	idle.cleanup();

	const active = renderFrame(false, true);
	const badge = [...active.host.querySelectorAll<HTMLElement>("div")].find(
		(node) => node.textContent === "390×1046",
	);
	expect(badge).toBeDefined();
	expect(badge?.className).toContain("bg-primary");
	// frame 底边下方、水平居中，且跟着 --astravia-design-lscale 反向缩放。
	expect(badge?.style.top).toBe("100%");
	expect(badge?.style.transform).toBe("translateX(-50%) scale(var(--astravia-design-lscale, 1))");
	active.cleanup();
});

it("covers a frame that has nothing painted yet with the loading overlay", async () => {
	const pending = renderFrame(false);
	// 静态底 + 三点（见 FrameLoadingOverlay）。
	expect(pending.host.querySelector(".astravia-design-loading-dots")).not.toBeNull();
	pending.cleanup();

	// 有位图就说明这一帧已经画得出来了，占位不该再出现（位图自己盖在上面）。
	const { view } = await coveredRasters([{ id: "home", width: 390, height: 1046 }]);
	const painted = renderFrame(false, false, view);
	expect(painted.host.querySelector(".astravia-design-loading-dots")).toBeNull();
	painted.cleanup();
});

it("lays a tall frame's base tiles over it top to bottom, each where it was cut from", async () => {
	const height = 38_800;
	const { view, store } = await coveredRasters([{ id: "home", width: 390, height }]);
	const { host, cleanup } = renderFrame(false, false, view, { height });
	const grid = store.snapshot("home")?.layers.find((layer) => layer.ratio === 0.5)?.grid ?? [];
	const images = pictureImages(host);
	expect(grid.length).toBeGreaterThan(1);
	expect(images).toHaveLength(grid.length);
	images.forEach((img, index) => {
		expect(img.src).toMatch(/^blob:/);
		expect(img.style.top).toBe(`${(grid[index].y / height) * 100}%`);
		expect(img.style.height).toBe(`${(grid[index].height / height) * 100}%`);
	});
	cleanup();
});

it("adds sharper tiles only around where the canvas settled, on top of the base layer", async () => {
	const height = 38_800;
	const { view, store } = await coveredRasters([{ id: "home", width: 390, height }], { dpr: 2 });
	// 2 倍层截了大半（最后一块没截），还不能当底层，只能叠在基础层上面。
	const sharpGrid = store.snapshot("home")?.layers.find((layer) => layer.ratio === 2)?.grid ?? [];
	sharpGrid.slice(0, -1).forEach((rect, index) =>
		store.commit({ persisted: true, frameId: "home", ratio: 2, index, generation: 0, stamp: "s", rect, blob: new Blob(["2x"]) }),
	);
	const { host, cleanup } = renderFrame(false, false, view, { height });
	const before = host.querySelectorAll("img[aria-hidden]").length;
	// 100% 缩放停在长图中段：底层照旧整层铺着，2 倍块只挂视口上下一屏以内的。
	act(() => view.setSettled({ zoom: 1, viewport: { x: 0, y: 20_000, width: 1280, height: 800 } }));
	const images = [...host.querySelectorAll<HTMLImageElement>("img[aria-hidden]")];
	const sharp = images.slice(before);
	expect(sharp.length).toBeGreaterThan(0);
	for (const img of sharp) {
		const top = (Number.parseFloat(img.style.top) / 100) * height;
		expect(top).toBeGreaterThan(20_000 - 800 - 4_096);
		expect(top).toBeLessThan(20_000 + 1_600);
	}
	// 缩回远景：高倍块全部撤下。
	act(() => view.setSettled({ zoom: 0.1, viewport: { x: 0, y: 0, width: 12_800, height: 8_000 } }));
	expect(host.querySelectorAll("img[aria-hidden]").length).toBeLessThanOrEqual(before);
	cleanup();
});

function urlsOf(store: RasterStore, ratio: number): string[] {
	const layer = store.snapshot("home")?.layers.find((candidate) => candidate.ratio === ratio);
	return (layer?.tiles ?? []).flatMap((tile) => (tile?.url ? [tile.url] : []));
}

const srcOf = (img: HTMLImageElement): string => img.getAttribute("src") ?? "";

/** 垫底的缩略层：随光栅同步解码（decoding="sync"），第一次画的时候就在。 */
function backdropImages(host: HTMLElement): HTMLImageElement[] {
	return [...host.querySelectorAll<HTMLImageElement>('img[aria-hidden][decoding="sync"]')];
}

/** 画面本身的图，不含垫底的缩略层。 */
function pictureImages(host: HTMLElement): HTMLImageElement[] {
	return [...host.querySelectorAll<HTMLImageElement>('img[aria-hidden]:not([decoding="sync"])')];
}

function shownUrls(host: HTMLElement): string[] {
	return pictureImages(host).map(srcOf);
}

/** 此刻真的画在屏上的图：还没解码完的 img 挂着但藏着。 */
function paintedUrls(host: HTMLElement): string[] {
	return pictureImages(host)
		.filter((img) => img.style.visibility !== "hidden")
		.map(srcOf);
}

/** 图取到了（load）。happy-dom 不加载 blob: 图片，替它触发；它的 decode() 当场完成。 */
async function decode(host: HTMLElement, urls: readonly string[]): Promise<void> {
	await act(async () => {
		for (const img of host.querySelectorAll<HTMLImageElement>("img[aria-hidden]")) {
			if (urls.includes(img.getAttribute("src") ?? "")) img.dispatchEvent(new Event("load"));
		}
	});
}

/** 解码由测试放行：浏览器里 load 之后还要过几帧到几十帧才解码完，这之前 img 什么都不画。 */
function holdDecodes(): { finish(): Promise<void>; restore(): void } {
	const pending: (() => void)[] = [];
	const spy = vi
		.spyOn(HTMLImageElement.prototype, "decode")
		.mockImplementation(() => new Promise<void>((resolve) => pending.push(resolve)));
	return {
		finish: () =>
			act(async () => {
				for (const resolve of pending.splice(0)) resolve();
			}),
		restore: () => spy.mockRestore(),
	};
}

it("keeps the layer on screen until the sharper one replacing it has decoded", async () => {
	const { view, store } = await coveredRasters([{ id: "home", width: 390, height: 1046 }], { dpr: 2, ratios: [2] });
	const { host, cleanup } = renderFrame(false, false, view);
	act(() => view.setSettled({ zoom: 0.2, viewport: { x: 0, y: 0, width: 8_000, height: 5_000 } }));
	const half = urlsOf(store, 0.5);
	expect(shownUrls(host)).toEqual(half);
	await decode(host, half);
	// 放大到 100%：2 倍层接手，但解码完之前 0.5 倍那张照样在底下垫着，画布底色不会透出来。
	act(() => view.setSettled({ zoom: 1, viewport: { x: 0, y: 0, width: 1_600, height: 1_000 } }));
	const sharp = urlsOf(store, 2);
	expect(shownUrls(host)).toEqual(expect.arrayContaining([...half, ...sharp]));
	await decode(host, sharp);
	expect(shownUrls(host)).toEqual(sharp);
	cleanup();
});

it("keeps the old layer painted until the new one has decoded, not merely loaded", async () => {
	const { view, store } = await coveredRasters([{ id: "home", width: 390, height: 1046 }], { dpr: 2, ratios: [2] });
	const { host, cleanup } = renderFrame(false, false, view);
	act(() => view.setSettled({ zoom: 0.2, viewport: { x: 0, y: 0, width: 8_000, height: 5_000 } }));
	const half = urlsOf(store, 0.5);
	await decode(host, half);
	const decodes = holdDecodes();
	try {
		act(() => view.setSettled({ zoom: 1, viewport: { x: 0, y: 0, width: 1_600, height: 1_000 } }));
		const sharp = urlsOf(store, 2);
		// 2 倍图取到了但还没解码完：这时撤掉旧图，整帧就空到它解码完为止（缩放停下后闪一下）。
		await decode(host, sharp);
		expect(paintedUrls(host)).toEqual(half);
		await decodes.finish();
		expect(paintedUrls(host)).toEqual(sharp);
		expect(shownUrls(host)).toEqual(sharp);
	} finally {
		decodes.restore();
		cleanup();
	}
});

it("waits for the decode of the tiles in view only", async () => {
	const height = 38_800;
	const { view, store } = await coveredRasters([{ id: "home", width: 390, height }]);
	const requested: string[] = [];
	const spy = vi.spyOn(HTMLImageElement.prototype, "decode").mockImplementation(function (this: HTMLImageElement) {
		requested.push(srcOf(this));
		return Promise.resolve();
	});
	try {
		// 100% 停在第一块的下半截：第二块就在视口下面不到一屏，但此刻看不见。
		const first = store.snapshot("home")?.layers.find((layer) => layer.ratio === 1)?.grid[0];
		if (!first) throw new Error("base layer has no grid");
		act(() => view.setSettled({ zoom: 1, viewport: { x: 0, y: first.height - 1_000, width: 1_280, height: 800 } }));
		const { host, cleanup } = renderFrame(false, false, view, { height });
		const base = urlsOf(store, 1);
		expect(base.length).toBeGreaterThan(3);
		await decode(host, base);
		// 一块图解出来十几二十兆：看不见的块催它解码只是白占解码缓存，闪不闪也没人看得到。
		expect(requested).toEqual([base[0]]);
		// 它们取到就算数：滚进视口时合成器自己会解。
		expect(paintedUrls(host)).toEqual(base);
		cleanup();
	} finally {
		spy.mockRestore();
	}
});

/**
 * 没解码完的图合成器什么都不画。刚滚进视口的 frame 没有旧画面可垫，露出来的就是画布底色，
 * 过一会儿图才冒出来：平移幅度一大，进视口的 frame 挨个闪一下。垫一层缩略图就是先糊后清。
 */
it("keeps the thumbnail under the picture, so a frame whose picture has not decoded yet is not a hole", async () => {
	const { view, store } = await coveredRasters([{ id: "home", width: 390, height: 1046 }]);
	const decodes = holdDecodes();
	try {
		act(() => view.setSettled({ zoom: 1, viewport: { x: 0, y: 0, width: 1_600, height: 1_200 } }));
		const { host, cleanup } = renderFrame(false, false, view);
		const base = urlsOf(store, 1);
		await decode(host, base);
		// 基础层取到了、还在解码：它藏着，底下的缩略层照画。
		expect(paintedUrls(host)).toEqual([]);
		const backdrop = backdropImages(host);
		expect(backdrop.map(srcOf)).toEqual(urlsOf(store, 0.125));
		expect(backdrop.every((img) => img.style.visibility !== "hidden")).toBe(true);
		// 垫在下面：DOM 里排在画面的图前头。
		const all = [...host.querySelectorAll<HTMLImageElement>("img[aria-hidden]")];
		expect(all.indexOf(backdrop[0])).toBeLessThan(all.indexOf(pictureImages(host)[0]));
		await decodes.finish();
		expect(paintedUrls(host)).toEqual(base);
		cleanup();
	} finally {
		decodes.restore();
	}
});

it("shows the thumbnail at once when zooming out makes it the layer on show", async () => {
	const { view, store } = await coveredRasters([{ id: "home", width: 390, height: 1046 }]);
	act(() => view.setSettled({ zoom: 0.2, viewport: { x: 0, y: 0, width: 8_000, height: 5_000 } }));
	const { host, cleanup } = renderFrame(false, false, view);
	const thumb = urlsOf(store, 0.125);
	await decode(host, [...thumb, ...urlsOf(store, 0.5)]);
	// 缩到最远景：垫底的那张 img 原地转成画面，它早就取到了，不会再有一次 load 来告诉我们。
	act(() => view.setSettled({ zoom: 0.05, viewport: { x: 0, y: 0, width: 32_000, height: 20_000 } }));
	await act(async () => {});
	expect(paintedUrls(host)).toEqual(thumb);
	expect(shownUrls(host)).toEqual(thumb);
	cleanup();
});

it("mounts the thumbnail once when it is itself the layer on show", async () => {
	const { view, store } = await coveredRasters([{ id: "home", width: 390, height: 1046 }]);
	act(() => view.setSettled({ zoom: 0.05, viewport: { x: 0, y: 0, width: 32_000, height: 20_000 } }));
	const { host, cleanup } = renderFrame(false, false, view);
	expect(shownUrls(host)).toEqual(urlsOf(store, 0.125));
	expect(backdropImages(host)).toEqual([]);
	cleanup();
});

it("keeps a recaptured tile's old picture until the new one has decoded", async () => {
	const { view, store } = await coveredRasters([{ id: "home", width: 390, height: 1046 }]);
	const { host, cleanup } = renderFrame(false, false, view);
	const before = urlsOf(store, 0.5);
	await decode(host, before);
	const rect = store.snapshot("home")?.layers.find((layer) => layer.ratio === 0.5)?.grid[0];
	if (!rect) throw new Error("no grid");
	act(() => {
		store.invalidate("home");
		store.commit({ persisted: true, frameId: "home", ratio: 0.5, index: 0, generation: 1, stamp: "s", rect, blob: new Blob(["new"]) });
	});
	const after = urlsOf(store, 0.5);
	expect(after).not.toEqual(before);
	expect(shownUrls(host)).toEqual([...before, ...after]);
	await decode(host, after);
	expect(shownUrls(host)).toEqual(after);
	cleanup();
});

it("keeps knowing which tiles have decoded however often one of them is recaptured", async () => {
	const { view, store } = await coveredRasters([{ id: "home", width: 390, height: 8_000 }]);
	const { host, cleanup } = renderFrame(false, false, view, { height: 8_000 });
	const first = urlsOf(store, 0.5);
	expect(first.length).toBeGreaterThan(1);
	await decode(host, first);
	const rect = store.snapshot("home")?.layers.find((layer) => layer.ratio === 0.5)?.grid[0];
	if (!rect) throw new Error("no grid");
	// agent 一直在改这一帧的上半截：第一块重截了几百次，第二块一直没变、早就解码过。
	for (let round = 1; round <= 300; round += 1) {
		act(() => {
			store.invalidate("home");
			const generation = store.snapshot("home")?.generation ?? round;
			store.commit({ persisted: true, frameId: "home", ratio: 0.5, index: 0, generation, stamp: "s", rect, blob: new Blob([`r${round}`]) });
		});
		await decode(host, urlsOf(store, 0.5).slice(0, 1));
	}
	// 新画面每一块都解码过：旧图全撤，不留一张重截前的垫在底下。
	expect(shownUrls(host)).toEqual(urlsOf(store, 0.5));
	cleanup();
});

it("keeps a tile's image element when the tile moves from the overlay to the base layer", async () => {
	const height = 8_000;
	const { view, store } = await coveredRasters([{ id: "home", width: 390, height }], { dpr: 2 });
	const sharpGrid = store.snapshot("home")?.layers.find((layer) => layer.ratio === 2)?.grid ?? [];
	expect(sharpGrid.length).toBeGreaterThan(1);
	const commitSharp = (index: number) =>
		store.commit({ persisted: true, frameId: "home", ratio: 2, index, generation: 0, stamp: "s", rect: sharpGrid[index], blob: new Blob(["2x"]) });
	commitSharp(0);
	const { host, cleanup } = renderFrame(false, false, view, { height });
	act(() => view.setSettled({ zoom: 1, viewport: { x: 0, y: 0, width: 1_600, height: 1_000 } }));
	const first = urlsOf(store, 2)[0];
	const element = [...host.querySelectorAll("img[aria-hidden]")].find((img) => img.getAttribute("src") === first);
	expect(element).toBeDefined();
	// 剩下的块落地：2 倍层截齐，从「盖在上面」变成底层。已经画好的那一块不能重新挂载、重新解码。
	act(() => sharpGrid.slice(1).forEach((_, offset) => commitSharp(offset + 1)));
	const after = [...host.querySelectorAll("img[aria-hidden]")].find((img) => img.getAttribute("src") === first);
	expect(after).toBe(element);
	cleanup();
});

it("draws the base layer for a frame shown again whose sharp pixels have not been read back yet", async () => {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	try {
		const { view, store } = await coveredRasters([{ id: "home", width: 390, height: 1046 }], { dpr: 2, ratios: [2] });
		const zoomed = { zoom: 1, viewport: { x: 0, y: 0, width: 1_600, height: 1_000 } };
		act(() => view.setSettled(zoomed));
		const first = renderFrame(false, false, view);
		expect(shownUrls(first.host)).toEqual(urlsOf(store, 2));
		// 平移走开超过宽限期：2 倍块的像素回到库里（这里库里没有）。
		first.cleanup();
		act(() => vi.advanceTimersByTime(5_000));
		const again = renderFrame(false, false, view);
		expect(shownUrls(again.host).length).toBeGreaterThan(0);
		expect(shownUrls(again.host)).toEqual(urlsOf(store, 1));
		again.cleanup();
	} finally {
		vi.useRealTimers();
	}
});

it("keeps showing the previous picture, at its old size, after the frame's height changes", async () => {
	const { view, store } = await coveredRasters([{ id: "home", width: 390, height: 1000 }]);
	const release = store.retain("home");
	const old = urlsOf(store, 0.5);
	expect(old).toHaveLength(1);
	// agent 改稿让展开帧的内容高了 40px：新尺寸的块还没截，旧图照旧显示、贴左上角。
	store.syncFrames([{ id: "home", width: 390, height: 1040 }]);
	const { host, cleanup } = renderFrame(false, false, view, { height: 1040 });
	expect(shownUrls(host)).toEqual(old);
	const img = host.querySelector<HTMLImageElement>("img[aria-hidden]");
	expect(img?.style.top).toBe("0%");
	expect(img?.style.height).toBe(`${(1000 / 1040) * 100}%`);
	expect(host.querySelector(".astravia-design-loading-dots")).toBeNull();
	cleanup();
	release();
});

function item(key: string, onSelect: () => void = () => {}): FrameMenuItem {
	return { key, icon: <svg data-icon={key} />, label: `label:${key}`, onSelect };
}

it("puts the Frame Menu left of a lone-selected frame, in the given order, and reports clicks", () => {
	const clicked: string[] = [];
	const { host, cleanup } = renderFrame(false, true, null, {
		menuItems: ["ask", "expand", "copy-image"].map((key) => item(key, () => clicked.push(key))),
	});
	const menu = host.querySelector<HTMLElement>("[data-astravia-design-frame-menu]");
	// 贴在 frame 左侧外部、与顶边对齐。
	expect(menu?.style.right).toBe("100%");
	expect(menu?.className).toContain("top-0");
	const buttons = [...(menu?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
	expect(buttons.map((button) => button.textContent)).toEqual(["label:ask", "label:expand", "label:copy-image"]);
	// 胶囊按钮、主题色、图标 + 文字。
	expect(buttons[0]?.className).toContain("rounded-full");
	expect(buttons[0]?.className).toContain("bg-primary");
	expect(buttons[0]?.querySelector("svg")).not.toBeNull();
	act(() => buttons[1]?.click());
	expect(clicked).toEqual(["expand"]);
	// 按钮下方留着浮层挂载点（追问输入框挂这里）。
	expect(menu?.lastElementChild?.hasAttribute("data-astravia-design-frame-menu-slot")).toBe(true);
	cleanup();
});

it("keeps only the horizontal resize handle on an expanded frame", () => {
	const { host, cleanup } = renderFrame(false, true, null, { expanded: true, menuItems: [item("expand")] });
	const handles = host.querySelectorAll('[class*="resize"]');
	expect(handles).toHaveLength(1);
	expect(handles[0]?.className).toContain("cursor-ew-resize");
	cleanup();
});

it("shows no Frame Menu without items", () => {
	const { host, cleanup } = renderFrame(false, true, null, { menuItems: [] });
	expect(host.querySelector("[data-astravia-design-frame-menu]")).toBeNull();
	cleanup();
});

it("renders the core action as a two-line hero capsule with its caption", () => {
	const { host, cleanup } = renderFrame(false, true, null, {
		menuItems: [
			{ ...item("ask"), variant: "hero", caption: "改「Home dynamics」", active: true },
			item("expand"),
		],
	});
	const [hero, plain] = [...host.querySelectorAll<HTMLButtonElement>("[data-astravia-design-frame-menu] button")];
	expect(hero?.textContent).toBe("label:ask改「Home dynamics」");
	expect(hero?.getAttribute("aria-expanded")).toBe("true");
	expect(hero?.className).toContain("ring-primary/30");
	// 其余按钮仍是普通的单行胶囊。
	expect(plain?.className).toContain("h-7");
	cleanup();
});

it("rounds the frame's four corners by 12px by default without painting a background", () => {
	const { host, cleanup } = renderFrame(false, true);
	const surface = host.querySelector<HTMLElement>("[data-astravia-design-frame] > div.relative");
	// 圆角走 inline style（可在画布上调），没设过就是 12px。
	expect(surface?.style.borderRadius).toBe("12px");
	// 底色会在缩放到非整数像素时透出一圈亮边，不能带回来。
	expect(surface?.className).not.toMatch(/\bbg-/);
	cleanup();
});

it("tells the page how round its frame is, so the engine can drop backdrop-filter at the corners", () => {
	radii.length = 0;
	const { cleanup } = renderFrame(false, true);
	// 没设过圆角就是画布默认的 12px；设备级圆角走同一条通道，由引擎按阈值判断。
	expect(radii).toEqual([12]);
	cleanup();
});

it("keeps every frame on its own compositor layer so zooming stretches it instead of re-decoding the bitmap", async () => {
	const { view } = await coveredRasters([{ id: "home", width: 390, height: 1046 }]);
	const { host, cleanup } = renderFrame(false, false, view);
	// 常驻而不是缩放时才开：开关本身就要整层重画，起手照样卡。
	expect(host.querySelector<HTMLElement>("[data-astravia-design-frame]")?.style.willChange).toBe("transform");
	cleanup();
});
