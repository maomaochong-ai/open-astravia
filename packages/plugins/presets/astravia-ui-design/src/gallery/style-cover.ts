/**
 * 风格卡的封面图：清单里 `role: "cover"` 的那份二进制资源。
 *
 * 封面是上游从 demo.html 预渲染好的一张 webp。风格墙上每张卡用它当静态缩略图，代替
 * 「每张卡现场挂一个 iframe 去解析整份 demo」——后者在几十张连排时会把滚动拖垮。
 *
 * 取图走宿主的 `network.request`（返回 base64）而不是 `<img src=远端地址>`：插件的出站
 * 请求本来就统一过宿主，不依赖渲染进程对外部图片地址的放行策略。
 *
 * 取到的封面落进插件私有 storage：一张封面 ~30KB，但每次请求要等近一秒的首字节，几十张
 * 排队就是「过了很久才出现」。落盘后第二次打开直接读本地，不再联网。
 */
import type { DesignSystem } from "../design-systems/types";
import { getPluginCtx } from "../plugin-context";

/** 同时在途的封面请求数：滚进视口的一排卡一起要图，不该一口气发几十个请求。 */
const MAX_CONCURRENT = 6;
const TIMEOUT_MS = 15_000;
const CACHE_DIR = "design-covers/";

export interface StyleCoverRef {
	url: string;
	/** 清单里记的体积；与地址一起做缓存键，上游重生成封面时体积几乎必变。 */
	bytes: number;
}

/** 清单里这套风格的封面；没有封面（或不是图片）返回 null，调用方退回色板。 */
export function styleCoverRef(system: DesignSystem): StyleCoverRef | null {
	const cover = system.resources.find((resource) => resource.role === "cover");
	return cover?.encoding === "binary" ? { url: cover.url, bytes: cover.bytes } : null;
}

/** 这张封面在落盘目录里的文件名：同一张封面的各代缓存共用前缀。 */
function coverStem(ref: StyleCoverRef): string {
	return new URL(ref.url).pathname.replace(/^\/+/, "").replace(/[^A-Za-z0-9._-]+/g, "-");
}

/** 缓存键，同时是落盘路径：地址 + 体积，不含任何需要转义的字符。 */
export function coverStoragePath(ref: StyleCoverRef): string {
	return `${CACHE_DIR}${coverStem(ref)}.${ref.bytes}.b64`;
}

const loaded = new Map<string, string>();
const inflight = new Map<string, Promise<string | null>>();
const waiting: Array<() => void> = [];
let active = 0;

/** 已经取到的封面（同步）。组件重挂载（滚出再滚回）时直接用，不闪、不重复请求。 */
export function cachedStyleCover(ref: StyleCoverRef): string | null {
	return loaded.get(coverStoragePath(ref)) ?? null;
}

async function withSlot<T>(task: () => Promise<T>): Promise<T> {
	if (active >= MAX_CONCURRENT) await new Promise<void>((resolve) => waiting.push(resolve));
	active += 1;
	try {
		return await task();
	} finally {
		active -= 1;
		waiting.shift()?.();
	}
}

async function readStored(ref: StyleCoverRef): Promise<string | null> {
	try {
		// 读回的是 { content, encoding }；封面向来按 base64 写盘，内容就是 data URL 的载荷。
		const stored = await getPluginCtx().fs.readFile(coverStoragePath(ref));
		return stored.content.length > 0 ? stored.content : null;
	} catch {
		return null;
	}
}

async function fetchRemote(ref: StyleCoverRef): Promise<string | null> {
	try {
		const response = await getPluginCtx().network.request<string>({
			url: ref.url,
			method: "GET",
			responseType: "base64",
			timeoutMs: TIMEOUT_MS,
		});
		if (!response.ok || typeof response.body !== "string" || response.body.length === 0) return null;
		return response.body;
	} catch {
		return null;
	}
}

/** 写盘，并顺手清掉同一张封面的旧版本——不清会越攒越多。 */
async function persist(ref: StyleCoverRef, base64: string): Promise<void> {
	try {
		const fs = getPluginCtx().fs;
		const path = coverStoragePath(ref);
		await fs.writeFile(path, base64, "base64");
		const prefix = `${CACHE_DIR}${coverStem(ref)}.`;
		const entries = await fs.readDir(CACHE_DIR).catch(() => []);
		const stale = entries
			.map((entry) => (typeof entry === "string" ? entry : entry.path))
			.filter((name) => name.startsWith(prefix) && name !== path);
		if (stale.length > 0) await Promise.all(stale.map((name) => fs.delete(name))).catch(() => {});
	} catch {
		// 清理是尽力而为，不影响显示。
	}
}

/**
 * 取一张封面，返回 data URL；失败返回 null（不缓存失败，下次进视口会再试）。
 * 先读本地落盘；没有才占一个网络名额去取，取到后写回。同一地址的并发调用共用一个请求。
 */
export function loadStyleCover(ref: StyleCoverRef): Promise<string | null> {
	const key = coverStoragePath(ref);
	const hit = loaded.get(key);
	if (hit) return Promise.resolve(hit);
	const pending = inflight.get(key);
	if (pending) return pending;
	const request = (async () => {
		let base64 = await readStored(ref);
		if (!base64) {
			base64 = await withSlot(() => fetchRemote(ref));
			if (!base64) return null;
			void persist(ref, base64);
		}
		const dataUrl = `data:image/webp;base64,${base64}`;
		loaded.set(key, dataUrl);
		return dataUrl;
	})().finally(() => inflight.delete(key));
	inflight.set(key, request);
	return request;
}

/** 测试用：清掉进程内缓存。 */
export function resetStyleCoverCache(): void {
	loaded.clear();
	inflight.clear();
	waiting.length = 0;
	active = 0;
}
