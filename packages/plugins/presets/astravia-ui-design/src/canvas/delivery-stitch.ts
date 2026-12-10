/**
 * 交付图（astravia_design_screenshot、复制完整长图、下载素材）的分块拼接。
 *
 * 比离屏视口上限还高的 frame 要逐块截、再拼成一张。拼接以前在画布页面的主线程上：解每一块、
 * 画进 2D canvas、toDataURL 整图编码，一次 38,800px 的长卷就是 100–230ms 的长任务，用户在
 * 画布上的手势当场卡一下。这里把解码、缩放、绘制、编码都放进一个专用 Worker，主线程只转交
 * 宿主交回的字符串、收回拼好的 data URL。
 *
 * 每次拼接起一个 Worker、拼完就终止：拼接画布动辄几十 MB，随 Worker 一起释放，不在两次截图
 * 之间攥着。块是截一块交一块：Worker 解码这一块的同时，宿主已经在截下一块。
 *
 * 起不了 Worker 的环境（不该出现在 Electron 里）在主线程上跑同一份代码：交付图是用户和 agent
 * 等着要的结果，宁可卡一下也要出图，这一点与画廊封面（没有 Worker 就不出）不同。
 */

/**
 * 拼接画布的物理像素上限。Chromium 的 canvas 单边最大 32767、总面积也有上限，
 * 2 倍屏下 16384 就是 8192 CSS px 的内容——再高的图按比例缩小，宁可略糊也不要出不了图。
 */
export const MAX_STITCH_EDGE_PX = 16_384;

/**
 * 要拼的整图。出图倍率不由调用方给：按第一块源图的实际倍率出，长边超过
 * {@link MAX_STITCH_EDGE_PX} 时整体缩到上限。截图倍率见 {@link reducedCaptureRatio}。
 */
export interface StitchTarget {
	/** 整图的 CSS 尺寸。 */
	width: number;
	height: number;
	format: "png" | "jpeg";
	/** 仅 jpeg，0–1。 */
	quality: number;
}

export interface StitchPiece {
	/** 宿主交回的这一块。 */
	dataUrl: string;
	/** 这一块的实际倍率（宿主结果的 scaleFactor）：旧宿主不按要求的倍率出图，以它为准。 */
	scaleFactor: number;
	/** 从这一块里取哪几行（这一块自己的 CSS 行坐标），落到整图的哪一行。 */
	srcTop: number;
	rows: number;
	destTop: number;
}

export interface StitchedImage {
	dataUrl: string;
	pixelWidth: number;
	pixelHeight: number;
}

export interface Stitch {
	/** 交一块。按交的顺序画；某一块解不出来，错误在 {@link Stitch.finish} 里抛出。 */
	add(piece: StitchPiece): void;
	/** 编码并交回整图。 */
	finish(): Promise<StitchedImage>;
	/** 截图中途失败、不要这张图了：释放 Worker 与它的画布。 */
	cancel(): void;
}

/**
 * 拼接图该按什么倍率截。拼出的图长边不超过 {@link MAX_STITCH_EDGE_PX}，超高的整体要缩小：
 * 出图倍率 = min(想要的, 上限 / 边长)。出图倍率不到 1 的（2 倍屏上一万六千像素以上的长卷）
 * 按 1 倍截、余下的在拼接时缩掉，不截用不上的像素；返回 null 表示照常按想要的倍率截。
 *
 * 只降到 1，不取中间的小数：边框宽度按设备像素取整，1.64 倍下 1px 边框是 1 个设备像素 =
 * 0.61 CSS px，长页面上一路累积成看得见的版面漂移，而 agent 正是拿这张图判断版面的；1 倍与
 * 2 倍下 1px 都是整 CSS 像素。不低于 1 同理（缩到 1 以下 1px 边框反而被补成整设备像素）。
 * 出图倍率在 1 与想要的之间的照常截，缩小交给拼接。
 *
 * `pixelRatio` 省略时宿主按显示器出图，这边只能拿画布所在屏的缩放来估；估错了只是多截或
 * 少截一点像素，拼出的尺寸由各块实际的 scaleFactor 决定。
 */
export function reducedCaptureRatio(width: number, height: number, pixelRatio: number | undefined): 1 | null {
	const wanted = pixelRatio ?? (typeof window === "undefined" ? 1 : window.devicePixelRatio || 1);
	const output = Math.min(wanted, MAX_STITCH_EDGE_PX / Math.max(1, height), MAX_STITCH_EDGE_PX / Math.max(1, width));
	return wanted > 1 && output <= 1 ? 1 : null;
}

/** {@link reducedCaptureRatio} 的结果要怎么放进截图请求：降就按原样出图（旧宿主忽略，按自己的倍率出）。 */
export function reducedRatioOptions(ratio: 1 | null): { pixelRatio?: number; exactPixelRatio?: boolean } {
	return ratio === null ? {} : { pixelRatio: ratio, exactPixelRatio: true };
}

interface StitchEnv {
	maxEdge: number;
	background: string;
}

interface StitchJob {
	add(piece: StitchPiece): Promise<void>;
	finish(): Promise<StitchedImage>;
}

/**
 * 一次拼接的全部像素活。会被 toString 拼进 Worker，所以只用 Worker 里也有的全局量
 * （fetch、createImageBitmap、OffscreenCanvas、FileReader），不引用模块内的任何名字。
 */
function createStitchJob(target: StitchTarget, env: StitchEnv): StitchJob {
	let canvas: OffscreenCanvas | null = null;
	let context: OffscreenCanvasRenderingContext2D | null = null;
	let scale = 1;
	return {
		async add(piece) {
			const source = await (await fetch(piece.dataUrl)).blob();
			const sourceScale = piece.scaleFactor > 0 ? piece.scaleFactor : 1;
			if (canvas === null || context === null) {
				scale = Math.min(sourceScale, env.maxEdge / target.height, env.maxEdge / target.width);
				canvas = new OffscreenCanvas(
					Math.max(1, Math.round(target.width * scale)),
					Math.max(1, Math.round(target.height * scale)),
				);
				context = canvas.getContext("2d");
				if (!context) throw new Error("2D context unavailable");
				context.fillStyle = env.background;
				context.fillRect(0, 0, canvas.width, canvas.height);
			}
			// 两头各自取整再相减：相邻两块在整图里首尾相接，不留缝也不重叠。
			const sy = Math.round(piece.srcTop * sourceScale);
			const sh = Math.round((piece.srcTop + piece.rows) * sourceScale) - sy;
			const sw = Math.round(target.width * sourceScale);
			const dy = Math.round(piece.destTop * scale);
			const dh = Math.round((piece.destTop + piece.rows) * scale) - dy;
			const dw = canvas.width;
			if (sh <= 0 || sw <= 0 || dh <= 0) return;
			// 解码时就裁好、缩好：缩小两倍以上时 drawImage 的默认插值会出锯齿，高质量缩放没有。
			const bitmap = await createImageBitmap(
				source,
				0,
				sy,
				sw,
				sh,
				sw === dw && sh === dh ? {} : { resizeWidth: dw, resizeHeight: dh, resizeQuality: "high" },
			);
			try {
				context.drawImage(bitmap, 0, dy);
			} finally {
				bitmap.close();
			}
		},
		async finish() {
			if (canvas === null) throw new Error("tall frame produced no tiles");
			const blob = await canvas.convertToBlob(
				target.format === "png" ? { type: "image/png" } : { type: "image/jpeg", quality: target.quality },
			);
			const dataUrl = await new Promise<string>((resolve, reject) => {
				const reader = new FileReader();
				reader.onload = () =>
					typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("stitch encode failed"));
				reader.onerror = () => reject(new Error("stitch encode failed"));
				reader.readAsDataURL(blob);
			});
			return { dataUrl, pixelWidth: canvas.width, pixelHeight: canvas.height };
		},
	};
}

const ENV: StitchEnv = { maxEdge: MAX_STITCH_EDGE_PX, background: "#ffffff" };

type StitchMessage = { type: "piece"; piece: StitchPiece } | { type: "finish" };
type StitchReply = { image: StitchedImage } | { error: string };

/** Worker 里块一块接一块地画；某一块失败后不再画，finish 交回那个错误。 */
function workerBody(target: StitchTarget): string {
	return `const createStitchJob = ${createStitchJob.toString()};
const job = createStitchJob(${JSON.stringify(target)}, ${JSON.stringify(ENV)});
let chain = Promise.resolve();
self.onmessage = (event) => {
	const message = event.data;
	if (message.type === "piece") {
		chain = chain.then(() => job.add(message.piece));
		chain.catch(() => {});
		return;
	}
	chain
		.then(() => job.finish())
		.then(
			(image) => self.postMessage({ image }),
			(error) => self.postMessage({ error: String((error && error.message) || error) }),
		);
};`;
}

function spawnWorker(target: StitchTarget): Worker | null {
	if (typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined") return null;
	// 内联源码 + Blob URL：插件经模块联邦加载，Worker 入口的产物路径不由插件决定（同 raster/ingest）。
	const url = URL.createObjectURL(new Blob([workerBody(target)], { type: "text/javascript" }));
	try {
		return new Worker(url);
	} catch {
		return null;
	} finally {
		URL.revokeObjectURL(url);
	}
}

export function startStitch(target: StitchTarget): Stitch {
	const worker = spawnWorker(target);
	if (!worker) return inlineStitch(target);
	const result = new Promise<StitchedImage>((resolve, reject) => {
		worker.onmessage = (event: MessageEvent<StitchReply>) => {
			worker.terminate();
			const reply = event.data;
			if ("image" in reply) resolve(reply.image);
			else reject(new Error(reply.error));
		};
		worker.onerror = () => {
			worker.terminate();
			reject(new Error("stitch worker crashed"));
		};
	});
	// 没人 finish（截图中途失败后 cancel）时不留未处理的 rejection。
	result.catch(() => {});
	const post = (message: StitchMessage): void => worker.postMessage(message);
	return {
		add: (piece) => post({ type: "piece", piece }),
		finish: () => {
			post({ type: "finish" });
			return result;
		},
		cancel: () => worker.terminate(),
	};
}

function inlineStitch(target: StitchTarget): Stitch {
	const job = createStitchJob(target, ENV);
	let chain = Promise.resolve();
	return {
		add: (piece) => {
			chain = chain.then(() => job.add(piece));
			chain.catch(() => {});
		},
		finish: () => chain.then(() => job.finish()),
		cancel: () => {},
	};
}
