import { readFile } from "node:fs/promises";
import { parentPort } from "node:worker_threads";
import type { HistoryEntry, SessionHistoryInfo } from "@astravia/runtime-core";
import { projectSessionFileInfo, projectSessionFileText } from "./file-conversation-session-services.js";

/**
 * 会话历史解析的 worker 入口。
 *
 * 主进程里这份解析是同步纯计算：4 MB 会话约 190 ms、20 MB 约 1.5 s，期间所有窗口的
 * IPC 一起停摆。把它挪到线程外的唯一代价是一次 structured clone，而这条路本来就只
 * 用来「看一份历史」。
 *
 * 协议刻意做成一次请求一次响应：调用方为每个请求开一个 Promise，超时/出错就回退到
 * 主线程实现——worker 挂掉绝不能变成「会话打不开」。
 *
 * 两种请求：`history` 回传整份历史投影（打开会话用），`session-info` 只回传列表需要的
 * 摘要（侧栏列表用）。后者不把几十 MB 的历史对象图搬回主线程，但同样把解析留在工作线程。
 */
export interface HistoryParseHistoryRequest {
	readonly id: number;
	readonly kind: "history";
	readonly sessionPath: string;
}

export interface HistoryParseSessionInfoRequest {
	readonly id: number;
	readonly kind: "session-info";
	readonly sessionPath: string;
	readonly fallbackCwd: string;
}

export type HistoryParseRequest = HistoryParseHistoryRequest | HistoryParseSessionInfoRequest;

/**
 * 调用方填的内容：`id` 由请求方分配，调用方不需要知道。
 *
 * 拆分写法（而不是 `Omit<HistoryParseRequest, "id">`）是因为对联合类型做 `Omit` 只会
 * 留下各分支共有的字段。
 */
export type HistoryParseRequestPayload =
	| Omit<HistoryParseHistoryRequest, "id">
	| Omit<HistoryParseSessionInfoRequest, "id">;

export type HistoryParseResponse =
	| { readonly id: number; readonly ok: true; readonly kind: "history"; readonly history: HistoryEntry[] }
	| { readonly id: number; readonly ok: true; readonly kind: "session-info"; readonly info: SessionHistoryInfo }
	| { readonly id: number; readonly ok: false; readonly error: string };

const port = parentPort;
if (port) {
	port.on("message", (message: HistoryParseRequest) => {
		void (async () => {
			try {
				if (message.kind === "session-info") {
					const text = await readFile(message.sessionPath, "utf8");
					const info = await projectSessionFileInfo(message.sessionPath, text, message.fallbackCwd);
					port.postMessage({
						id: message.id,
						ok: true,
						kind: "session-info",
						info,
					} satisfies HistoryParseResponse);
					return;
				}
				const text = await readFile(message.sessionPath, "utf8");
				const { history } = projectSessionFileText(message.sessionPath, text);
				port.postMessage({ id: message.id, ok: true, kind: "history", history } satisfies HistoryParseResponse);
			} catch (error) {
				const reason = error instanceof Error ? error.message : String(error);
				port.postMessage({ id: message.id, ok: false, error: reason } satisfies HistoryParseResponse);
			}
		})();
	});
}
