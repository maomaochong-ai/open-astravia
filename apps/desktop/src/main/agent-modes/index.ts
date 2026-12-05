/**
 * 工作模式注册表。
 *
 * 唯一编辑来源：`modes/*.md`（frontmatter 存 id/label/description/icon，正文存提示词，
 * 英文撰写）。构建期由 `scripts/build-agent-modes.mjs` 内联生成同目录的 `modes-data.ts`，
 * 运行时零文件系统依赖（main 进程由 vite 打成单 bundle，运行时读盘的 __dirname 会失效）。
 *
 * 归属在 desktop 而非 coding-agent：模式是桌面产品的概念——新会话页的 toggle 与图标（icon）
 * 都只对桌面有意义，CLI 与 SDK 宿主不传 agentMode。
 * coding-agent 只保留一个 `core.mode` block 槽位，正文由宿主经 `resolveModePrompt` 注入。
 *
 * 模式之间只有提示词正文不同：叙事方式与 Deliverables 清单由共享 partial 统一，不设任何
 * 按模式切换的渲染能力位。
 *
 * 与 persona 正交：mode 提示词作为独立 `mode` block 注入，用户仍可另选 persona。
 */

import { FILE_MODES } from "./modes-data.js";

/**
 * 合法工作模式 id。跨进程边界（IPC、preload、renderer）退化为 string + 运行时校验，
 * 只有 main 进程内部拿得到这个收敛后的联合类型。
 */
export type AgentMode = (typeof FILE_MODES)[number]["id"];

export interface ModePromptInfo {
	id: AgentMode;
	label: string;
	description: string;
	/** iconify class，供新会话页遍历注册表渲染模式入口。 */
	icon: string;
	prompt: string;
}

export const MODE_PROMPTS: readonly ModePromptInfo[] = FILE_MODES;

export const ALL_AGENT_MODES: readonly AgentMode[] = FILE_MODES.map((mode) => mode.id);

/**
 * 出厂默认模式，也是配置缺省与校验失败时的回落值。用户以程序员为主，所以默认编程模式。
 * 历史会话缺记录时不走这里，固定按 LEGACY_SESSION_AGENT_MODE 恢复。
 */
export const DEFAULT_AGENT_MODE: AgentMode = "coding";

export function isAgentMode(value: unknown): value is AgentMode {
	return typeof value === "string" && (ALL_AGENT_MODES as readonly string[]).includes(value);
}

/** 按模式 id 解析专用提示词正文；未知 / 未传 id 返回空字符串（= 不追加 mode block）。 */
export function getModePrompt(mode: string | undefined): string {
	if (!mode) return "";
	return MODE_PROMPTS.find((m) => m.id === mode)?.prompt ?? "";
}
