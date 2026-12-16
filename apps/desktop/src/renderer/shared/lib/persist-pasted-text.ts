import { recordInputFilesAdded } from "@shared/lib/app-monitor-events";
import { pathBasename } from "@shared/lib/utils";

const DRAFT_BUCKET = "draft";

/**
 * 超过任一上限的粘贴文本改存成文件。
 *
 * 整段文本进编辑器会变成成千上万个 Lexical 节点，发出去后消息气泡还要整篇
 * 走 markdown 解析，而 remark-gfm 解析 JSON 的耗时随体积近似平方增长
 * （160 KB 约 1.7 s，再翻倍就是数秒），两头都会把渲染主线程卡死。
 * 字符数挡住单行压缩 JSON，行数挡住格式化后的长文件。
 */
export const LONG_PASTE_CHAR_LIMIT = 20_000;
export const LONG_PASTE_LINE_LIMIT = 500;

export function isLongPastedText(text: string): boolean {
	if (text.length > LONG_PASTE_CHAR_LIMIT) return true;
	let lines = 1;
	for (let index = text.indexOf("\n"); index !== -1; index = text.indexOf("\n", index + 1)) {
		lines += 1;
		if (lines > LONG_PASTE_LINE_LIMIT) return true;
	}
	return false;
}

let counter = 0;

function timestamp(date: Date): string {
	const pad = (value: number) => String(value).padStart(2, "0");
	return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

/** 落盘失败返回 null，调用方退回按原文插入。 */
export async function persistPastedText(text: string, sessionId: string | null): Promise<string | null> {
	try {
		const persisted = await window.astravia.dialog.persistPastedText(
			sessionId || DRAFT_BUCKET,
			`pasted-${timestamp(new Date())}-${++counter}`,
			text,
		);
		if (!persisted) return null;
		recordInputFilesAdded("paste", [
			{
				path: persisted.path,
				name: pathBasename(persisted.path),
				isDirectory: false,
				sizeBytes: persisted.sizeBytes,
			},
		]);
		return persisted.path;
	} catch (error) {
		console.error("[input-editor] persist pasted text failed:", error);
		return null;
	}
}
