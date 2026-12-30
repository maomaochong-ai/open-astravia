import { detectCliMode } from "../cli/detect-cli-mode.js";

// 进程角色用于隔离日志文件：GUI 主进程与各 sidecar/CLI 子进程不再共写同一份
// 日志文件，消除多进程并发追加与归档 rename 的竞态。判别顺序与 main.ts 顶层
// 完全一致（ocr > action > pdf > help > agent-rpc），共用同一份轻量 argv 判定，
// 避免与启动分支不一致，也避免把整套 CLI 实现模块提前拉进主进程静态图。
export type ProcessRole = "gui" | "agent-rpc" | "ocr-cli" | "pdf-cli" | "action-cli" | "help-cli";

let cachedRole: ProcessRole | undefined;

export function detectProcessRole(): ProcessRole {
	if (cachedRole !== undefined) return cachedRole;
	cachedRole = computeRole(process.argv);
	return cachedRole;
}

export function resolveProcessRole(argv: readonly string[]): ProcessRole {
	switch (detectCliMode(argv)) {
		case "ocr":
			return "ocr-cli";
		case "action":
			return "action-cli";
		case "pdf":
			return "pdf-cli";
		case "help":
			return "help-cli";
		case "agent-rpc":
			return "agent-rpc";
		default:
			return "gui";
	}
}

function computeRole(argv: string[]): ProcessRole {
	return resolveProcessRole(argv);
}

// GUI 不带后缀，保持现有 `<日期>.log` 习惯与向后兼容；其余角色带 role+pid，
// 不同进程文件名互不重叠（归档 rename 目标也因此互不碰撞）。
export function roleFileSuffix(role: ProcessRole): string {
	return role === "gui" ? "" : `.${role}.${process.pid}`;
}
