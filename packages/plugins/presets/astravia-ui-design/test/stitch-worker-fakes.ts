import { vi } from "vitest";

/**
 * 交付拼接 Worker 的测试替身。delivery-stitch 只经由 `new Worker(blobUrl)` 与 postMessage
 * 跟 Worker 打交道，所以边界放在 Worker 构造函数上：把它拼出来的真实 Worker 源码跑起来，
 * 只把浏览器的像素 API（fetch、createImageBitmap、OffscreenCanvas）换成记账的假货。
 */
export interface StitchProbe {
	/** 起过几个 Worker。 */
	workers: number;
	/** 还没终止的 Worker 数。 */
	live: number;
	/** 每次解码：源 data URL、裁哪一片（源图物理像素）、缩到多大（没缩为 null）。 */
	decoded: { source: string; crop: number[]; resize: number[] | null }[];
	/** 每张拼接画布：尺寸、每块画到哪一行、按什么格式编码。 */
	canvases: { width: number; height: number; drawnAt: number[]; encoded: { type: string; quality?: number } | null }[];
}

export function installStitchWorker(): StitchProbe {
	const probe: StitchProbe = { workers: 0, live: 0, decoded: [], canvases: [] };
	const sources = new Map<string, Blob>();
	let nextUrl = 0;
	vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
		const url = `blob:stitch-worker-${nextUrl++}`;
		sources.set(url, blob as Blob);
		return url;
	});
	vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);

	const fetchDataUrl = async (url: string) => ({ blob: async () => new Blob([url]) });
	const createImageBitmap = async (
		blob: Blob,
		sx: number,
		sy: number,
		sw: number,
		sh: number,
		options: { resizeWidth?: number; resizeHeight?: number },
	) => {
		const resize = options.resizeWidth === undefined ? null : [options.resizeWidth, options.resizeHeight ?? 0];
		probe.decoded.push({ source: await blob.text(), crop: [sx, sy, sw, sh], resize });
		return { close: () => undefined };
	};
	class FakeOffscreenCanvas {
		readonly record: StitchProbe["canvases"][number];
		constructor(
			readonly width: number,
			readonly height: number,
		) {
			this.record = { width, height, drawnAt: [], encoded: null };
			probe.canvases.push(this.record);
		}
		getContext(): unknown {
			const drawnAt = this.record.drawnAt;
			return { fillStyle: "", fillRect: () => undefined, drawImage: (_bitmap: unknown, _x: number, y: number) => drawnAt.push(y) };
		}
		async convertToBlob(options: { type: string; quality?: number }): Promise<Blob> {
			this.record.encoded = options;
			return new Blob([`${this.width}x${this.height}`], { type: options.type });
		}
	}

	class SandboxWorker {
		onmessage: ((event: { data: unknown }) => void) | null = null;
		onerror: (() => void) | null = null;
		private readonly self: { onmessage: ((event: { data: unknown }) => void) | null; postMessage(data: unknown): void };
		private readonly booted: Promise<void>;
		private terminated = false;

		constructor(url: string) {
			probe.workers += 1;
			probe.live += 1;
			this.self = {
				onmessage: null,
				postMessage: (data) =>
					setTimeout(() => {
						if (!this.terminated) this.onmessage?.({ data: structuredClone(data) });
					}, 0),
			};
			const blob = sources.get(url);
			if (!blob) throw new Error(`unknown worker url ${url}`);
			this.booted = blob.text().then((source) => {
				new Function("self", "fetch", "createImageBitmap", "OffscreenCanvas", "FileReader", source)(
					this.self,
					fetchDataUrl,
					createImageBitmap,
					FakeOffscreenCanvas,
					FileReader,
				);
			});
		}

		postMessage(data: unknown): void {
			const copy = structuredClone(data);
			void this.booted.then(() => this.self.onmessage?.({ data: copy }));
		}

		terminate(): void {
			if (!this.terminated) probe.live -= 1;
			this.terminated = true;
		}
	}
	vi.stubGlobal("Worker", SandboxWorker);
	vi.stubGlobal("OffscreenCanvas", FakeOffscreenCanvas);
	return probe;
}
