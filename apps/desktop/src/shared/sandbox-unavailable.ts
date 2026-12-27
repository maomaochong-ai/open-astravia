/** 沙盒起不来的原因，从会话创建失败的报错里取回。 */
export interface SandboxUnavailableInfo {
	/** `process.platform` 的取值。 */
	readonly platform: string;
	/** 能力探测给出的原因码，如 `probe_command_failed`。 */
	readonly reason: string;
	/** 沙盒组件自己的报错原文；没有时为空串。 */
	readonly details: string;
}

const SANDBOX_UNAVAILABLE = /Sandbox is unavailable on (\S+) \(([\w-]+)\)\.([\s\S]*)$/;

/**
 * 报错是「沙盒不可用」时取出平台、原因与细节，否则返回 null。
 * IPC 只把异常的 message 带到渲染进程，错误码在半路就丢了，所以按文案识别；
 * 文案出自主进程的 `formatSandboxUnavailableMessage`。
 */
export function sandboxUnavailableOf(message: string): SandboxUnavailableInfo | null {
	const match = SANDBOX_UNAVAILABLE.exec(message);
	if (!match) return null;
	const [, platform = "", reason = "", rest = ""] = match;
	const details = rest
		.split("\n")
		.filter((line) => !line.startsWith("path="))
		.join("\n")
		.trim();
	return { platform, reason, details };
}
