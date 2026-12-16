import { vi } from "vitest";
import type { AstraviaDesignFrameEntry } from "../src/astravia-design/manifest-types";

/**
 * 封面 Worker 的测试替身。cover-compose 只经由 `new Worker(blobUrl)` 和 postMessage 与
 * Worker 打交道，所以边界就放在 Worker 构造函数上：
 *
 * - ManualWorker：只记录收到的消息，由测试决定何时、回什么。测页面侧的调度与取消。
 * - 沙箱 Worker：把 cover-compose 拼出来的真实 Worker 源码跑起来，只把浏览器 API
 *   （IndexedDB、OffscreenCanvas、createImageBitmap、fetch）换成内存假货。测 Worker 本身。
 */

export function frame(id: string, x: number, y: number, width: number, height: number): AstraviaDesignFrameEntry {
	return { id, file: `frames/${id}.tsx`, title: id, x, y, width, height, meta: { width, height, title: id } };
}

interface Message {
	type: string;
	id: number;
	[key: string]: unknown;
}

export class ManualWorker {
	static instances: ManualWorker[] = [];
	readonly posted: Message[] = [];
	onmessage: ((event: { data: unknown }) => void) | null = null;
	onerror: (() => void) | null = null;
	terminated = false;

	constructor() {
		ManualWorker.instances.push(this);
	}

	postMessage(message: Message): void {
		this.posted.push(structuredClone(message));
	}

	terminate(): void {
		this.terminated = true;
	}

	jobs(): Message[] {
		return this.posted.filter((message) => message.type === "compose");
	}

	reply(id: number, dataUrl: string | null): void {
		this.onmessage?.({ data: { id, dataUrl } });
	}

	crash(): void {
		this.onerror?.();
	}
}

/** 打桩一个「支持 Worker 与 OffscreenCanvas」的环境，Worker 换成 ManualWorker。 */
export function installManualWorker(): void {
	ManualWorker.instances = [];
	vi.stubGlobal("Worker", ManualWorker);
	vi.stubGlobal("OffscreenCanvas", class {});
	vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:cover-worker");
	vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
}

type Callback = (() => void) | null;

interface FakeRequest<T> {
	result: T | undefined;
	onsuccess: Callback;
	onerror: Callback;
}

const later = (run: () => void): void => {
	setTimeout(run, 0);
};

/** 只实现封面 Worker 用到的那一小块 IndexedDB。 */
export class FakeIndexedDb {
	/** 表名 → 键 → 值。null 表示库还不存在。 */
	stores: Map<string, Map<string, unknown>> | null;
	opened = 0;
	closed = 0;
	connection: { onversionchange: Callback } | null = null;

	constructor(stores: Record<string, Record<string, unknown>> | null) {
		this.stores =
			stores === null
				? null
				: new Map(Object.entries(stores).map(([name, values]) => [name, new Map(Object.entries(values))]));
	}

	open(_name: string, version?: number): FakeRequest<unknown> & { transaction: { abort(): void } | null; onupgradeneeded: Callback } {
		const request = {
			result: undefined as unknown,
			transaction: null as { abort(): void } | null,
			onupgradeneeded: null as Callback,
			onsuccess: null as Callback,
			onerror: null as Callback,
		};
		later(() => {
			if (this.stores === null) {
				// 和浏览器一样：库不存在时 open 先走一次升级，中止了就不建库、请求失败。
				let aborted = false;
				request.transaction = { abort: () => (aborted = true) };
				request.onupgradeneeded?.();
				if (aborted) return request.onerror?.();
				this.stores = new Map();
			}
			if (version !== undefined) throw new Error("the cover worker must not ask for a version");
			this.opened += 1;
			request.result = this.connect();
			request.onsuccess?.();
		});
		return request;
	}

	private connect(): unknown {
		let open = true;
		const connection = {
			onversionchange: null as Callback,
			objectStoreNames: { contains: (name: string) => this.stores?.has(name) === true },
			close: () => {
				if (open) this.closed += 1;
				open = false;
			},
			transaction: (name: string, _mode: string) => {
				if (!open) throw new Error("InvalidStateError: the connection is closed");
				const store = this.stores?.get(name);
				if (!store) throw new Error(`NotFoundError: ${name}`);
				let pending = 0;
				const tx = { oncomplete: null as Callback, onerror: null as Callback, onabort: null as Callback };
				const track = <T>(run: () => T): FakeRequest<T> => {
					pending += 1;
					const request: FakeRequest<T> = { result: undefined, onsuccess: null, onerror: null };
					later(() => {
						request.result = run();
						request.onsuccess?.();
						pending -= 1;
						if (pending === 0) later(() => tx.oncomplete?.());
					});
					return request;
				};
				return Object.assign(tx, {
					objectStore: () => ({
						count: (key: string) => track(() => (store.has(key) ? 1 : 0)),
						get: (key: string) => track(() => store.get(key)),
						put: (value: unknown, key: string) =>
							track(() => {
								store.set(key, value);
								return key;
							}),
					}),
				});
			},
		};
		this.connection = connection;
		return connection;
	}
}

export interface SandboxProbe {
	db: FakeIndexedDb;
	/** 每次 createImageBitmap：源 data URL 与要求的解码尺寸。 */
	decoded: { source: string; width: number; height: number }[];
	/** 同时存活（未 close）的位图数的峰值。 */
	maxOpenBitmaps: number;
	/** 每张封面画布：尺寸与画在上面的位图位置。 */
	canvases: { width: number; height: number; draws: number[][] }[];
	/** 解码卡住的开关：设成 promise 时每次解码都等它。 */
	decodeGate: Promise<void> | null;
}

/**
 * 打桩一个 Worker 构造函数：把 cover-compose 交给 URL.createObjectURL 的源码真的跑起来，
 * 浏览器 API 换成内存假货。
 */
export function installSandboxWorker(db: FakeIndexedDb): SandboxProbe {
	const probe: SandboxProbe = { db, decoded: [], maxOpenBitmaps: 0, canvases: [], decodeGate: null };
	const sources = new Map<string, Blob>();
	let nextUrl = 0;
	vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
		const url = `blob:cover-worker-${nextUrl++}`;
		sources.set(url, blob as Blob);
		return url;
	});
	vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);

	let openBitmaps = 0;
	const createImageBitmap = async (
		blob: Blob,
		options: { resizeWidth: number; resizeHeight: number },
	): Promise<{ close(): void }> => {
		openBitmaps += 1;
		probe.maxOpenBitmaps = Math.max(probe.maxOpenBitmaps, openBitmaps);
		probe.decoded.push({ source: await blob.text(), width: options.resizeWidth, height: options.resizeHeight });
		if (probe.decodeGate) await probe.decodeGate;
		let open = true;
		return {
			close: () => {
				if (open) openBitmaps -= 1;
				open = false;
			},
		};
	};
	class FakeOffscreenCanvas {
		readonly record: { width: number; height: number; draws: number[][] };
		constructor(width: number, height: number) {
			this.record = { width, height, draws: [] };
			probe.canvases.push(this.record);
		}
		getContext(): unknown {
			const draws = this.record.draws;
			return {
				fillStyle: "",
				fillRect: () => undefined,
				drawImage: (_bitmap: unknown, ...rect: number[]) => draws.push(rect),
			};
		}
		async convertToBlob(): Promise<Blob> {
			return new Blob(["jpeg"], { type: "image/jpeg" });
		}
	}
	const fetchDataUrl = async (url: string) => ({ blob: async () => new Blob([url]) });

	class SandboxWorker {
		onmessage: ((event: { data: unknown }) => void) | null = null;
		onerror: (() => void) | null = null;
		private readonly self: { onmessage: ((event: { data: unknown }) => void) | null; postMessage(data: unknown): void };
		private readonly booted: Promise<void>;

		constructor(url: string) {
			this.self = {
				onmessage: null,
				postMessage: (data) => later(() => this.onmessage?.({ data: structuredClone(data) })),
			};
			const blob = sources.get(url);
			if (!blob) throw new Error(`unknown worker url ${url}`);
			this.booted = blob.text().then((source) => {
				new Function("self", "indexedDB", "OffscreenCanvas", "createImageBitmap", "fetch", "FileReader", source)(
					this.self,
					db,
					FakeOffscreenCanvas,
					createImageBitmap,
					fetchDataUrl,
					FileReader,
				);
			});
		}

		postMessage(data: unknown): void {
			const copy = structuredClone(data);
			void this.booted.then(() => this.self.onmessage?.({ data: copy }));
		}

		terminate(): void {}
	}
	vi.stubGlobal("Worker", SandboxWorker);
	vi.stubGlobal("OffscreenCanvas", FakeOffscreenCanvas);
	return probe;
}
