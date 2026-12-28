/**
 * 主进程事件循环的阻塞探针。
 *
 * 「活跃会话一跑起来整个应用就转圈/无响应」这类问题，本机没法复现（需要用户那种
 * 几十 MB 的会话与真实项目）。能做的事是把「主线程被谁占住了」变成可回收的证据：
 * 一个不会停的定时器每 100 ms 醒一次，如果实际醒了 300 ms 以上，说明中间有同步工作
 * 把事件循环卡住了——记一条带标签的日志，用户把日志发回来就能定位到具体阶段。
 *
 * 单条阻塞只能说明「有事」，成片的阻塞才说明「有东西在循环」。所以探针另外做风暴
 * 检测：一个窗口内连续多次阻塞时回调 `onStorm`，调用方趁这个机会抓一次 CPU profile，
 * 否则未打标签的长阻塞永远只能靠猜。
 *
 * 探针自身成本是每 100 ms 一次比较，可以忽略；日志只在真的阻塞时产生。
 */
export interface LoopLagProbeOptions {
	/** 低于这个时长不记，避免把正常的 GC 抖动算进来。 */
	readonly lagThresholdMs?: number;
	readonly intervalMs?: number;
	/** `tag` 是这一段阻塞之前最后一次打的标签，用来区分「谁」把主线程占住了。 */
	readonly onLag: (lagMs: number, tag: string | undefined) => void;
	/** 成片阻塞时回调一次，给调用方抓 profile 用。 */
	readonly onStorm?: (storm: LoopLagStorm) => void;
	/** 标签超过这么久没被消费就作废，避免把它算到很久以后的一次阻塞上。 */
	readonly phaseTtlMs?: number;
	readonly stormWindowMs?: number;
	readonly stormMinEvents?: number;
	readonly stormCooldownMs?: number;
	/** 仅供测试注入。 */
	readonly now?: () => number;
}

export interface LoopLagStorm {
	/** 窗口内的阻塞次数。 */
	readonly count: number;
	readonly totalMs: number;
	readonly maxMs: number;
	/** 窗口内最后一次被消费到的标签。 */
	readonly tag: string | undefined;
}

export interface LoopLagProbe {
	/** 给当前这一段同步工作打标签；下一条阻塞日志会带上它。 */
	tag(label: string): void;
	stop(): void;
}

/**
 * 全局待消费标签：任意模块都可以打标，不必拿到探针实例。
 *
 * 主线程上的同步工作散在主进程各个模块里（项目扫描、会话列表刷新、配置读写），
 * 把探针实例逐层下传会把依赖图搞乱；改成模块级变量，谁占住主线程谁打标，
 * 探针在下一条阻塞日志里消费它（只消费一次，避免张冠李戴）。
 */
let pendingPhase: string | undefined;
let pendingPhaseAt = 0;

/** 给「接下来这一段同步工作」打标签；不传表示清空（正常返回时用）。 */
export function tagLoopPhase(label: string | undefined): void {
	pendingPhase = label;
	pendingPhaseAt = label === undefined ? 0 : Date.now();
}

const DEFAULT_LAG_THRESHOLD_MS = 300;
const DEFAULT_INTERVAL_MS = 100;
const DEFAULT_PHASE_TTL_MS = 5_000;
const DEFAULT_STORM_WINDOW_MS = 10_000;
const DEFAULT_STORM_MIN_EVENTS = 3;
const DEFAULT_STORM_COOLDOWN_MS = 60_000;

export function startLoopLagProbe(options: LoopLagProbeOptions): LoopLagProbe {
	const now = options.now ?? (() => performance.now());
	const threshold = options.lagThresholdMs ?? DEFAULT_LAG_THRESHOLD_MS;
	const intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
	const phaseTtlMs = options.phaseTtlMs ?? DEFAULT_PHASE_TTL_MS;
	const stormWindowMs = options.stormWindowMs ?? DEFAULT_STORM_WINDOW_MS;
	const stormMinEvents = options.stormMinEvents ?? DEFAULT_STORM_MIN_EVENTS;
	const stormCooldownMs = options.stormCooldownMs ?? DEFAULT_STORM_COOLDOWN_MS;

	let expectedAt = now() + intervalMs;
	let currentTag: string | undefined;
	let recent: { at: number; lagMs: number; tag: string | undefined }[] = [];
	let lastStormAt = Number.NEGATIVE_INFINITY;
	const timer = setInterval(() => {
		const at = now();
		const lag = at - expectedAt;
		expectedAt = at + intervalMs;
		if (lag < threshold) return;
		// 标签只消费一次：下一段阻塞默认是「无标签」，避免把旧标签张冠李戴。
		// 显式标签优先，其次是用模块级打标的那一段。
		// 打标发生在阻塞开始前，所以标签的年龄里本来就包含这段阻塞本身：只拿 phaseTtlMs
		// 卡会让超过 TTL 的长阻塞（真正最该归因的那些）一律丢掉标签、变成 unlabeled。
		// 判定为「不超过 TTL 之前打的标」：年龄 = lag（阻塞本身）+ 阻塞开始前的领先量。
		const moduleTag =
			pendingPhase !== undefined && Date.now() - pendingPhaseAt <= phaseTtlMs + lag ? pendingPhase : undefined;
		const tag = currentTag ?? moduleTag;
		currentTag = undefined;
		pendingPhase = undefined;
		pendingPhaseAt = 0;
		// 每段阻塞只记一条：曾经在这里重复回调过一次，风暴期间等于把同步写盘量翻倍。
		options.onLag(lag, tag);

		const onStorm = options.onStorm;
		if (!onStorm) return;
		recent.push({ at: Date.now(), lagMs: lag, tag });
		recent = recent.filter((entry) => Date.now() - entry.at <= stormWindowMs);
		if (recent.length < stormMinEvents || Date.now() - lastStormAt < stormCooldownMs) return;
		lastStormAt = Date.now();
		const storm: LoopLagStorm = {
			count: recent.length,
			totalMs: recent.reduce((sum, entry) => sum + entry.lagMs, 0),
			maxMs: recent.reduce((max, entry) => Math.max(max, entry.lagMs), 0),
			tag: recent.at(-1)?.tag,
		};
		recent = [];
		onStorm(storm);
	}, intervalMs);
	// 探针绝不能拖住进程退出。
	timer.unref?.();

	return {
		tag(label: string): void {
			currentTag = label;
		},
		stop(): void {
			clearInterval(timer);
			currentTag = undefined;
			recent = [];
		},
	};
}
