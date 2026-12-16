import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * 沙箱 HOME 是每次调用的空目录，git 会因此找不到用户身份而无法提交。
 * 用 GIT_CONFIG_GLOBAL 指回用户真实的全局配置，只读使用。
 */
export function resolveGitGlobalConfig(): string | undefined {
	const home = homedir();
	return [join(home, ".gitconfig"), join(home, ".config", "git", "config")].find((path) => existsSync(path));
}
