import { readFile } from "node:fs/promises";
import type { AsyncExecutionGate, CommandProcessPort, DesktopCommandPort } from "../shared/desktop-command.js";
import { parseOcrDesktopResponse, parseOcrJsonDocument } from "../shared/ocr-document.js";
import { formatOcrDocumentForAgent } from "../tools/extract-text-from-pdf/extract-text-from-pdf-tool.js";
import { createNodeAstraviaDesktopCommandPort } from "./astravia-desktop-command-port.js";
import { createNodeCommandProcessHost } from "./command-process.js";

/**
 * `read` 直接读 PDF 的文本入口。
 *
 * 老行为把 `.pdf` 当二进制拒绝，模型只能猜着去调 `extract_text_from_pdf`；对齐后的 `read`
 * 自身认得 PDF：文本层优先，扫不动就渲染成图走 OCR——这套能力复用的还是宿主已有的
 * `--ocr-pdf` 命令，不另起一条解析链。
 *
 * 任何失败都返回 `null`，交给 `read` 回退到原来的「二进制文件」提示：读不了 PDF 不该让
 * 一次读取整体失败。
 */
export interface PdfTextReaderOptions {
	readonly executionGate?: AsyncExecutionGate;
	readonly commandProcess?: CommandProcessPort;
	readonly desktop?: DesktopCommandPort;
	/** 单次返回给模型的字符上限。整份文本仍写在 OCR JSON 旁。 */
	readonly maxChars?: number;
	readonly timeoutMs?: number;
}

const DEFAULT_MAX_CHARS = 8_000;
const DEFAULT_TIMEOUT_MS = 30 * 60 * 1000;

export function createNodePdfTextReader(
	options: PdfTextReaderOptions = {},
): (absolutePath: string) => Promise<string | null> {
	const commandProcess = options.commandProcess ?? createNodeCommandProcessHost();
	const desktop = options.desktop ?? createNodeAstraviaDesktopCommandPort({ commandProcess });
	const maxChars = options.maxChars ?? DEFAULT_MAX_CHARS;
	const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

	return async (absolutePath: string): Promise<string | null> => {
		const outputPath = `${absolutePath}.ocr.json`;
		try {
			const located = await desktop.locate();
			const run = () =>
				desktop.run(located.path, ["--ocr-pdf", absolutePath, "--output", outputPath], {
					timeoutMs,
					maxBufferBytes: 32 * 1024 * 1024,
				});
			const result = options.executionGate ? await options.executionGate.run(run) : await run();
			const response = parseOcrDesktopResponse(result.stdout);
			if (!response.ok || !response.output) return null;
			const document = parseOcrJsonDocument(await readFile(response.output, "utf8"));
			return formatOcrDocumentForAgent(document, maxChars, response.output);
		} catch {
			return null;
		}
	};
}
