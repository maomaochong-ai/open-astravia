export type CliModeKind = "ocr" | "action" | "pdf" | "help" | "agent-rpc";

/**
 * 轻量识别进程是否处于 One-shot CLI / agent-rpc 模式，次序与各命令解析器的优先级一致
 * （ocr > action > pdf > help > agent-rpc）。只扫描 argv，不加载任何 CLI 实现模块，
 * 让主进程可以在 ready 前完成 userData 与 Chromium 开关配置，同时避免把完整桌面主进程图
 * 提前求值进短生命周期子进程。
 */
export function detectCliMode(argv: readonly string[]): CliModeKind | null {
	if (argv.some((arg) => arg === "--ocr-pdf" || arg === "--ocr-img" || arg === "ocr")) return "ocr";
	if (argv.includes("action")) return "action";
	if (argv.some((arg) => arg === "--html-to-pdf" || arg === "pdf")) return "pdf";
	if (argv.includes("-h") || argv.includes("--help")) return "help";
	if (argv.includes("--agent-rpc")) return "agent-rpc";
	return null;
}
