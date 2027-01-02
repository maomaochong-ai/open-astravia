import { open } from "node:fs/promises";
import type { Message } from "@astravia/ai";
import type { HistoryEntry } from "@astravia/runtime-core";
import { stripLegacySwarmSnapshots } from "./conversation-file-codec.js";
import { projectSessionFileText } from "./file-conversation-session-services.js";

/**
 * 会话文件尾部的「快速预览」读取。
 *
 * 为什么需要：打开一个已有会话时，首屏内容完全取决于一次「读全文 + 解析 + 投影」。
 * 实测 2 MB 会话约 220 ms、6.5 MB 约 2 s，慢的这部分就是解析全部历史。
 *
 * 关键点：会话 JSONL 的每一行本身就是一条 `HistoryEntry`，所以只读最后一段字节、
 * 逐行 `JSON.parse`，就已经是一份可用的历史——不需要走严格校验的 codec，也不要求
 * 序号连续。这里刻意只做这一层，**不**去猜 turn 边界：把尾部若干条交给渲染层已有的
 * `fullHistoryToChat` 投影，行的 id 都来自 `entryId`，随后被完整历史替换时不会错位。
 *
 * 约束（都在下面代码里体现）：
 * - 首行可能是被切断的半行，必须丢掉；
 * - 单行损坏就跳过，不能让预览整块失败；
 * - 不保证覆盖完整历史，调用方必须把它当作「临时内容」，随后用完整历史替换。
 * - 文件本身装得进预算（`truncated: false`）时调用方会把它当作完整历史；这时必须走
 *   与完整读取相同的严格投影，否则会漏掉错误/压缩边界/耗时/分支等条目，甚至把
 *   渲染端首屏的残缺历史当成规范历史。
 */
export const SESSION_PREVIEW_TAIL_BYTES = 2 * 1024 * 1024;

/** 只读文件尾部的字节，返回解析出的记录；文件比预算短时 truncated 为 false。 */
export async function readSessionHistoryTail(
	filePath: string,
	tailBytes: number = SESSION_PREVIEW_TAIL_BYTES,
): Promise<SessionHistoryTail> {
	const handle = await open(filePath, "r");
	try {
		const { size } = await handle.stat();
		const length = Math.min(size, tailBytes);
		const start = size - length;
		const buffer = Buffer.alloc(length);
		await handle.read(buffer, 0, length, start);
		const text = buffer.toString("utf8");
		if (start === 0) {
			try {
				// 整份文件已在手里：严格投影一次，结果与 openViewer 的完整历史完全一致。
				const { history } = projectSessionFileText(filePath, text);
				return { history, truncated: false };
			} catch {
				// 文件可能正被写入（尾部半行）或损坏：退回片段语义，让渲染端继续走完整读取/错误路径。
				return { history: parseHistoryTailText(text, false), truncated: true };
			}
		}
		// 从中间开始读时首行一定是半行，必须丢掉。
		return { history: parseHistoryTailText(text, true), truncated: true };
	} finally {
		await handle.close();
	}
}

export interface SessionHistoryTail {
	readonly history: HistoryEntry[];
	/** true 表示只返回了尾部片段，调用方应尽快用完整历史替换。 */
	readonly truncated: boolean;
}

/** 能独立还原成历史条目的记录类型（即 {@link HistoryEntry} 的几种形态）。 */
const HISTORY_ENTRY_TYPES = new Set(["message", "compaction", "assistant_turn_timing", "error", "custom_marker"]);

function documentEntryOf(value: unknown): { readonly id?: string; readonly parentId?: string | null } {
	if (!value || typeof value !== "object") return {};
	const record = value as { documentEntry?: unknown };
	const entry = record.documentEntry;
	if (!entry || typeof entry !== "object") return {};
	const candidate = entry as { id?: unknown; parentId?: unknown };
	return {
		...(typeof candidate.id === "string" ? { id: candidate.id } : {}),
		...(typeof candidate.parentId === "string" || candidate.parentId === null
			? { parentId: candidate.parentId }
			: {}),
	};
}

/**
 * 一条记录 → 一条可交给 `fullHistoryToChat` 的历史条目。
 *
 * 会话文件每行是一个信封：`{ recordType: "conversation.event", event: {...} }`，而 `event`
 * 是 Runtime 事件（`turn.started` / `message.appended` / `usage.update` …），**不是**
 * `HistoryEntry`。只把行 JSON.parse 出来直接当历史用，会让渲染层拿到没有 `type: "message"`
 * 也没有 `message` 字段的对象，投影时抛错，首屏两段式于是整块失效、回退到完整创建路径。
 *
 * 只有 `message.appended` 能从片段里独立还原（它的 `message` 自带 role / content）。
 * 其余事件要么依赖前后文（turn 边界、压缩清单、用量），要么对首屏没有意义，一律丢掉：
 * 预览本来就只是临时内容，随后会被完整历史替换。
 */
function toHistoryEntry(value: unknown): HistoryEntry | null {
	if (!value || typeof value !== "object") return null;
	const envelope = value as Record<string, unknown>;
	const hasEvent = Boolean(envelope.event && typeof envelope.event === "object");
	const record = (hasEvent ? envelope.event : envelope) as Record<string, unknown>;
	if (typeof record.type !== "string") return null;
	if (record.type === "message.appended") {
		const message = record.message;
		if (!message || typeof message !== "object") return null;
		const role = (message as { role?: unknown }).role;
		// 与 history 投影口径一致：只保留对话消息，续写副本与系统消息不进历史。
		if (role !== "user" && role !== "assistant" && role !== "toolResult") return null;
		const origin = record.origin as { kind?: unknown } | undefined;
		if (origin?.kind === "continuation") return null;
		const documentEntry = hasEvent ? documentEntryOf(envelope) : {};
		const entryId =
			typeof record.entryId === "string"
				? record.entryId
				: typeof documentEntry.id === "string"
					? documentEntry.id
					: undefined;
		return {
			type: "message",
			...(entryId !== undefined ? { entryId } : {}),
			...(documentEntry.parentId !== undefined ? { parentId: documentEntry.parentId } : {}),
			...(typeof record.messageId === "string" ? { messageId: record.messageId } : {}),
			...(typeof record.turnId === "string" ? { turnId: record.turnId } : {}),
			message: message as Message,
		};
	}
	if (HISTORY_ENTRY_TYPES.has(record.type)) return record as HistoryEntry;
	return null;
}

/** 逐行解析尾部文本：丢首行（可能被截断）、跳过坏行、只保留能还原成历史条目的行。 */
export function parseHistoryTailText(text: string, droppedLeadingLine = true): HistoryEntry[] {
	const lines = text.split("\n");
	// 文件末尾通常带换行，split 会多出一个空串。
	if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
	const start = droppedLeadingLine ? 1 : 0;
	const entries: HistoryEntry[] = [];
	for (let i = start; i < lines.length; i += 1) {
		const line = lines[i]?.replace(/\r$/, "");
		if (!line) continue;
		try {
			const value: unknown = JSON.parse(stripLegacySwarmSnapshots(line));
			const entry = toHistoryEntry(value);
			if (entry) entries.push(entry);
		} catch {
			// 半行、损坏行都跳过：预览宁缺一条，也不能整块失败。
		}
	}
	return entries;
}
