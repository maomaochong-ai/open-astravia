import { readAgentSettingsDocument } from "../agent-settings/settings-document-store.js";

/**
 * 终端用哪个 shell：与 Agent 命令共用同一个 `shellPath`。
 *
 * 只读全局设置（`~/.astravia/agent/settings.json`）。项目级覆盖对命令工具生效、对终端不生效
 * 是刻意的：终端是用户自己敲命令的地方，"这个项目里 pwsh 换成 bash" 是个很容易忘、
 * 又会把终端弄成另一套语义的隐式约定。
 *
 * 读不到、类型不对或用户没配时返回 undefined，由 `resolveTerminalShell` 走默认发现。
 */
export function readTerminalShellPath(): string | undefined {
	const value = readAgentSettingsDocument().shellPath;
	if (typeof value !== "string") return undefined;
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : undefined;
}
