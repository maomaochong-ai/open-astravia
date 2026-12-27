export interface PluginOffscreenCaptureOptions {
	/** 目标页面地址，仅允许 http(s)（如插件自己 spawn 的本地 dev server）。 */
	url: string;
	/** 视口宽度（CSS 像素）。 */
	width: number;
	/** 视口高度（CSS 像素）。 */
	height: number;
	/**
	 * 复用键。同 key 的请求串行执行并复用同一个离屏窗口：url 未变时跳过重新加载，
	 * SPA 页面可用 `prepareScript` 做客户端路由切换，省掉整页加载。省略则本次
	 * 请求独占一个窗口、用完即毁。窗口闲置一段时间后由宿主自动回收。
	 */
	sessionKey?: string;
	/** 页面加载完成（或复用窗口）后注入执行的脚本，如 postMessage 切路由。 */
	prepareScript?: string;
	/**
	 * 就绪表达式。宿主轮询它直到真值才截图，用于等待页面自己的「渲染完成」信号
	 * （如 `window.__ready === true`）。省略则加载完成即视为就绪。
	 */
	readyExpression?: string;
	/** 就绪后的静置时间（毫秒），等图片解码、过渡动画落定。 */
	settleMs?: number;
	/**
	 * 探针表达式。在**截图的同一时刻**（就绪 + 静置之后）对页面求值，结果经
	 * `JSON.stringify` 回传到 `PluginOffscreenCaptureResult.probe`。
	 *
	 * 存在的理由：渲染是这条链上最贵的一步，而位图是它最难用的产物——「这段文字换了
	 * 行没有」「这两条边对齐没有」在 DOM 里是确定的度量，在图里只能靠看。同一次渲染
	 * 顺带把度量取回来，比让调用方再渲染一次或让模型看图去猜都更可靠。
	 *
	 * 求值失败（抛错、返回不可序列化的值）不影响截图：`probe` 为 `undefined`，
	 * 位图照常返回。探针是搭车的附加信息，不是截图的前置条件。
	 */
	probeScript?: string;
	/** 整体超时（毫秒，含加载与就绪等待），宿主按自身上限收紧。 */
	timeoutMs?: number;
	format?: "jpeg" | "png";
	/** 仅 jpeg 生效，0–1。 */
	quality?: number;
	/**
	 * 期望的设备像素比，用于需要比屏幕更锐的交付图（如放大合成的渲染图）。
	 *
	 * 宿主把窗口放大、页面缩放同样倍数来实现：页面看到的 CSS 视口与不传时完全一致，
	 * 只有位图更密。默认只升不降（显示器本身已够就按显示器出，要更低见
	 * `exactPixelRatio`），上限 4；放大后的窗口边长超出宿主上限时自动降到放得下的
	 * 倍率。实际倍率以结果的 `scaleFactor` 为准。
	 *
	 * 缩放按会话键隔离；不带 `sessionKey` 的一次性请求共用一个分区，倍率不同的并发
	 * 一次性请求可能互相影响，需要指定倍率时请带 `sessionKey`。旧宿主忽略此字段。
	 */
	pixelRatio?: number;
	/**
	 * 为 true 时按 `pixelRatio` 原样出图，低于显示器缩放也照办，用于只要缩略图的场景：
	 * 位图越小，宿主在浏览器 UI 线程上的同步编码越短（2880×1800 的 JPEG 约 27ms，会卡住
	 * 所有窗口的输入）。
	 *
	 * 页面缩放最低 0.25（Chromium 的下限，再低它会悄悄抬回去、CSS 视口随之出错），所以
	 * 实际倍率不低于显示器缩放 × 0.25，上限与窗口边长约束同 `pixelRatio`。缩小后经典
	 * 滚动条仍占同样的窗口像素，折成 CSS 像素更宽（0.25 时约 60px），要精确 CSS 宽度的
	 * 页面请隐藏滚动条。旧宿主忽略此字段、照常不低于显示器缩放，以 `scaleFactor` 为准。
	 */
	exactPixelRatio?: boolean;
}

export interface PluginOffscreenCaptureResult {
	dataUrl: string;
	/**
	 * 实际生效的设备像素比：位图物理像素 = CSS 尺寸 × 此值。不传 `pixelRatio` 时跟随
	 * 主显示器的缩放（Retina 为 2）。
	 */
	scaleFactor: number;
	/**
	 * `probeScript` 的求值结果，经 JSON 往返。没传探针、求值抛错或结果不可序列化时
	 * 为 `undefined`——调用方无法从这里区分三者，探针本就不该承担错误报告。
	 */
	probe?: unknown;
}

/**
 * 主进程离屏窗口截图。与 DOM 克隆类方案（html-to-image 等）不同，这里走真实的
 * Chromium 渲染管线，产出与页面在屏显示逐像素一致的位图，不存在克隆重排带来的
 * 断行/亚像素偏差。需要 `capture.offscreen` 权限。
 */
export interface PluginCaptureApi {
	offscreen(options: PluginOffscreenCaptureOptions): Promise<PluginOffscreenCaptureResult>;
	/** 释放 sessionKey 对应的离屏窗口；下次同 key 请求会重新加载页面。幂等。 */
	releaseOffscreen(sessionKey: string): Promise<void>;
}
