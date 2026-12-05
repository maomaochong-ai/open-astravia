import { statSync } from "node:fs";

/** 判断「文件自上次推送以来是否真的变了」所需的最小信息。 */
export interface ViewerFileStamp {
	readonly size: number;
	readonly mtimeMs: number;
}

export interface ViewerChangeGate {
	/** 文件自上次 {@link ViewerChangeGate.commit} 以来变过就返回 true。 */
	hasChanged(): boolean;
	/** 记下当前文件状态为「已推送」；读取失败时不要调用，否则这次变更会被永久吞掉。 */
	commit(): void;
}

function statStamp(path: string): ViewerFileStamp {
	const stats = statSync(path);
	return { size: stats.size, mtimeMs: stats.mtimeMs };
}

/**
 * 只读查看器的推送闸门。
 *
 * 会话文件被 `fs.watch` 盯着，而编辑器与文件系统常为一次写入触发多个事件；订阅方每推
 * 一次都要把整份历史结构化克隆过 IPC（十几 MB 的会话一次十几毫秒主线程）。文件根本没变
 * 时这道闸门把事件挡掉，连读盘都省了——增量解析只在真的追加了整行时才值得跑。
 *
 * 时间戳只在读取成功时由 {@link ViewerChangeGate.commit} 落下：文件刚好被删除或替换时读
 * 取会失败，那样的事件要留给读取方处理，下一次变更也还能重试。
 */
export function createViewerChangeGate(
	path: string,
	readStamp: (path: string) => ViewerFileStamp = statStamp,
): ViewerChangeGate {
	let pushed: ViewerFileStamp | undefined;
	const peek = (): ViewerFileStamp | undefined => {
		try {
			return readStamp(path);
		} catch {
			return undefined;
		}
	};
	return {
		hasChanged(): boolean {
			const stamp = peek();
			// 拿不到 stat：判断交回读取方，它本来就要处理这种情况。
			if (stamp === undefined) return true;
			if (pushed !== undefined && pushed.size === stamp.size && pushed.mtimeMs === stamp.mtimeMs) {
				return false;
			}
			return true;
		},
		commit(): void {
			const stamp = peek();
			if (stamp !== undefined) pushed = stamp;
		},
	};
}
