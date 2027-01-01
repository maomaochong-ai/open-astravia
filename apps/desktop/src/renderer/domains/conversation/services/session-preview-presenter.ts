import type { HistoryEntry } from "@astravia/runtime-core";

/**
 * 打开已有会话时的「两段式首屏」编排。
 *
 * 第一段只读文件尾部（实测 4.7 MB 会话 11 ms，而全量要 1140 ms），把最近若干条
 * 历史先画出来；第二段再取完整历史替换它。抽成独立函数是为了能直接测顺序与
 * 跳过条件，而不是靠渲染整个会话管理器去间接观察。
 *
 * 与既有约束的关系：那条约束禁止「在已显示的行上方插入历史」。这里是把整个列表
 * 替换成同一份历史的超集，行的 id 都来自 `entryId`，底部对齐的滚动位置不会错位。
 */
export interface SessionPreviewStages {
	readonly readTail: () => Promise<{ history: HistoryEntry[]; truncated: boolean }>;
	readonly readFull: () => Promise<{ history: HistoryEntry[] }>;
	/** 尾部片段就绪（可能是空、也可能不完整）。 */
	readonly onTail: (history: HistoryEntry[]) => void | Promise<void>;
	/** 完整历史就绪。 */
	readonly onFull: (history: HistoryEntry[]) => void | Promise<void>;
	/** 首屏内容已提交（不等绘制屏障与完整历史），调用方可以开始会话恢复。 */
	readonly onFirstScreen?: () => void;
	/** 每次提交前调用，返回 false 表示这次打开已被取代、不要再往下走。 */
	readonly isCurrent?: () => boolean;
	/**
	 * 尾部片段已可用于首屏时，不再额外读整份文件；完整历史交给随后的 Runtime attach
	 * 延迟回传。大文件旧会话的完整历史可达数十 MB，预览与 attach 各克隆一次会明显拖慢首屏与发送。
	 */
	readonly skipTruncatedFullRead?: boolean;
}

export async function presentSessionPreview(stages: SessionPreviewStages): Promise<void> {
	let firstScreenSignaled = false;
	const signalFirstScreen = (): void => {
		if (firstScreenSignaled) return;
		firstScreenSignaled = true;
		stages.onFirstScreen?.();
	};
	try {
		const tail = await stages.readTail().catch(() => null);
		const stillCurrent = (): boolean => stages.isCurrent?.() ?? true;
		if (!stillCurrent()) return;

		// 文件本身就装得进片段（truncated=false）：片段即完整历史。
		// 小会话占了「切换会话」的绝大多数，再读一遍整文件、再把同一份历史投影一遍纯属浪费；
		// 直接提交这一份，完整读取根本不发起。
		if (tail && !tail.truncated && tail.history.length > 0) {
			await stages.onFull(tail.history);
			signalFirstScreen();
			return;
		}

		const truncatedTail = Boolean(tail?.truncated && tail.history.length > 0);
		const deferFull = Boolean(truncatedTail && stages.skipTruncatedFullRead);
		// 完整历史的读取在这里就发起，**不等片段提交完**。
		// 片段提交里通常含一次「等这一帧真的画出来」的屏障；那个屏障在窗口被遮挡或 rAF
		// 被节流时会一直等到超时（实测量到过 10 s），把它放在完整读取之前，等于让用户
		// 先看十秒半截内容、再等一两秒解析——正是「黑屏一会儿才出来」的形态。
		const fullPromise = deferFull ? undefined : stages.readFull();

		// 片段本身没有价值（读不到、或就是整份文件）时不做第二次渲染：
		// 否则会先画一遍、再画一遍同样的内容。
		if (truncatedTail) {
			const committed = stages.onTail(tail?.history ?? []);
			// 大文件尾片段已经可用：先放行会话恢复，完整历史在后台继续读取与映射。
			signalFirstScreen();
			await committed;
		}
		if (deferFull) return;

		const full = await (fullPromise ?? stages.readFull());
		if (!stillCurrent()) return;
		await stages.onFull(full.history);
		signalFirstScreen();
	} finally {
		signalFirstScreen();
	}
}
