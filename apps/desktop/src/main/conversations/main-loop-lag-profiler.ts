/**
 * 主线程卡顿时的 CPU 采样。
 *
 * 阻塞探针只能告诉我们「主线程被按住了 1.9 秒」，说不清是谁。诊断包里那几千条
 * 「main loop blocked」有九成没有标签：同步工作散在主进程各模块，靠人肉打标永远补不全。
 * 采样器把这件事反过来做——卡的时候直接采栈，把自耗时最多的几帧写进日志，
 * 下一次诊断包就能指名道姓。
 *
 * V8 的采样线程独立于 JS 线程，所以即使在主线程被完全占住时也能持续采到样本；
 * `stop` 需要回到 JS 线程，因此调用方要在窗口结束后再收尾。
 */
import { Session } from "node:inspector";

export interface LagProfileHotFrame {
	readonly frame: string;
	readonly samples: number;
	readonly share: number;
	/**
	 * 从调用者往上最多三层的链路。
	 *
	 * 进程创建这类原生帧没有 url，只报一个 `spawn` 谁也不知道是谁调的；
	 * 祖先帧才把它落回具体的调用点。
	 */
	readonly trace?: string;
}

export interface LagProfileDigest {
	readonly windowMs: number;
	readonly samples: number;
	readonly hot: readonly LagProfileHotFrame[];
}

interface InspectorProfileNode {
	readonly id: number;
	readonly callFrame: {
		readonly functionName: string;
		readonly url: string;
		readonly lineNumber: number;
	};
	readonly children?: readonly number[];
}

interface InspectorProfile {
	readonly nodes: readonly InspectorProfileNode[];
	readonly samples?: readonly number[];
}

interface InspectorSession {
	connect(): void;
	disconnect(): void;
	post(
		method: string,
		params?: Record<string, unknown>,
		callback?: (err: Error | null, result?: unknown) => void,
	): void;
}

export interface LagProfilerOptions {
	/** 采样间隔，单位微秒。1 ms 足够定位到函数。 */
	readonly samplingIntervalUs?: number;
	readonly maxFrames?: number;
	/** 仅供测试注入。 */
	readonly sessionFactory?: () => InspectorSession;
	readonly delay?: (ms: number) => Promise<void>;
}

export interface LagProfiler {
	readonly busy: boolean;
	/** 采一段窗口的 CPU 栈；已有采样在跑时直接返回 undefined。 */
	capture(windowMs: number): Promise<LagProfileDigest | undefined>;
}

const DEFAULT_SAMPLING_INTERVAL_US = 1_000;
const DEFAULT_MAX_FRAMES = 12;

/** V8 自己打的伪帧：空闲、GC、根。它们说明不了是谁占住了主线程。 */
const IGNORED_FUNCTIONS = new Set(["(idle)", "(program)", "(garbage collector)", "(root)"]);

/** 采样结果里只保留能指向我们自己的帧。 */
function isUsefulNode(node: InspectorProfileNode): boolean {
	if (IGNORED_FUNCTIONS.has(node.callFrame.functionName)) return false;
	// node: 前缀是 Node 自己的实现（文件系统、定时器），追进去只会挤出真正热帧。
	return !node.callFrame.url.startsWith("node:");
}

function formatFrame(node: InspectorProfileNode): string {
	const { functionName, url, lineNumber } = node.callFrame;
	const name = functionName.length > 0 ? functionName : "(anonymous)";
	if (url.length === 0) return name;
	// 只留文件名和行号：完整路径在日志里又长又没用。
	const trimmed = url.replace(/^file:\/\//, "").split("?")[0];
	const parts = trimmed.split(/[\\/]/);
	const file = parts.at(-1) ?? trimmed;
	return `${name} ${file}:${lineNumber + 1}`;
}

/** 链上最多写几层祖先：再多也只是把日志撑长。 */
const MAX_TRACE_DEPTH = 3;
/** 只给排在最前面的几帧挂链路，其余帧单独看名字就够了。 */
const TRACE_FRAME_COUNT = 3;

function buildParentMap(nodes: readonly InspectorProfileNode[]): Map<number, number> {
	const parentOf = new Map<number, number>();
	for (const node of nodes) {
		for (const child of node.children ?? []) parentOf.set(child, node.id);
	}
	return parentOf;
}

function formatTrace(
	nodeId: number,
	nodesById: ReadonlyMap<number, InspectorProfileNode>,
	parentOf: ReadonlyMap<number, number>,
): string {
	const segments: string[] = [];
	let current = parentOf.get(nodeId);
	while (current !== undefined && segments.length < MAX_TRACE_DEPTH) {
		const node = nodesById.get(current);
		if (!node) break;
		if (!IGNORED_FUNCTIONS.has(node.callFrame.functionName)) {
			const segment = formatFrame(node);
			if (segments.at(-1) !== segment) segments.push(segment);
		}
		current = parentOf.get(current);
	}
	return segments.join(" ← ");
}

function summarize(profile: InspectorProfile, windowMs: number, maxFrames: number): LagProfileDigest {
	const samples = profile.samples ?? [];
	const byNode = new Map<number, number>();
	for (const id of samples) byNode.set(id, (byNode.get(id) ?? 0) + 1);
	const nodesById = new Map<number, InspectorProfileNode>();
	for (const node of profile.nodes) nodesById.set(node.id, node);

	const ranked: Array<{ id: number; count: number }> = [];
	for (const [id, count] of byNode) {
		const node = nodesById.get(id);
		if (!node) continue;
		if (!isUsefulNode(node)) continue;
		ranked.push({ id, count });
	}
	ranked.sort((a, b) => b.count - a.count);

	const parentOf = buildParentMap(profile.nodes);
	const hot: LagProfileHotFrame[] = ranked.slice(0, maxFrames).map(({ id, count }, index) => {
		const node = nodesById.get(id);
		const trace = index < TRACE_FRAME_COUNT ? formatTrace(id, nodesById, parentOf) : "";
		return {
			frame: node ? formatFrame(node) : "(anonymous)",
			samples: count,
			share: samples.length > 0 ? count / samples.length : 0,
			...(trace.length > 0 ? { trace } : {}),
		};
	});
	return { windowMs, samples: samples.length, hot };
}

function post(session: InspectorSession, method: string, params?: Record<string, unknown>): Promise<unknown> {
	return new Promise((resolve, reject) => {
		session.post(method, params, (err, result) => {
			if (err) reject(err);
			else resolve(result);
		});
	});
}

export function createLagProfiler(options: LagProfilerOptions = {}): LagProfiler {
	const samplingIntervalUs = options.samplingIntervalUs ?? DEFAULT_SAMPLING_INTERVAL_US;
	const maxFrames = options.maxFrames ?? DEFAULT_MAX_FRAMES;
	const sessionFactory = options.sessionFactory ?? (() => new Session() as unknown as InspectorSession);
	const delay = options.delay ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
	let busy = false;

	return {
		get busy() {
			return busy;
		},
		async capture(windowMs: number): Promise<LagProfileDigest | undefined> {
			if (busy) return undefined;
			busy = true;
			let session: InspectorSession | undefined;
			try {
				session = sessionFactory();
				session.connect();
				await post(session, "Profiler.enable");
				await post(session, "Profiler.setSamplingInterval", { interval: samplingIntervalUs });
				await post(session, "Profiler.start");
				await delay(windowMs);
				const stopped = (await post(session, "Profiler.stop")) as { profile?: InspectorProfile } | undefined;
				const profile = stopped?.profile;
				if (!profile) return undefined;
				return summarize(profile, windowMs, maxFrames);
			} catch {
				// 采样是诊断手段，任何失败都不该影响应用本身。
				return undefined;
			} finally {
				busy = false;
				try {
					session?.disconnect();
				} catch {
					// 忽略：连接的会话已经失效时 disconnect 也会抛。
				}
			}
		},
	};
}
