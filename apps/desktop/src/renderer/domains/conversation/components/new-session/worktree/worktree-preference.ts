/**
 * 新会话页「新建工作树」开关的每项目偏好持久化（Issue #186）。
 * 首次进入某个项目时默认关闭；用户显式切换开关后按 projectCwd 记住上次选择。
 */

export const WORKTREE_PREFERENCE_STORAGE_KEY = "astravia-new-session-worktree-enabled-by-project";

const MAX_STORED_PROJECTS = 200;

function readStorageMap(): Record<string, boolean> {
	if (typeof localStorage === "undefined") return {};
	try {
		const raw = localStorage.getItem(WORKTREE_PREFERENCE_STORAGE_KEY);
		if (!raw) return {};
		const parsed: unknown = JSON.parse(raw);
		if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
		const result: Record<string, boolean> = {};
		for (const [key, value] of Object.entries(parsed)) {
			if (typeof value === "boolean") result[key] = value;
		}
		return result;
	} catch {
		return {};
	}
}

export function readProjectWorktreePreference(projectCwd: string): boolean {
	if (!projectCwd) return false;
	return readStorageMap()[projectCwd] === true;
}

export function writeProjectWorktreePreference(projectCwd: string, enabled: boolean): void {
	if (!projectCwd || typeof localStorage === "undefined") return;
	try {
		const map = readStorageMap();
		// 删除再插入，使最近更新的项目排在末尾，超出上限时淘汰最久未更新的记录。
		delete map[projectCwd];
		map[projectCwd] = enabled;
		const keys = Object.keys(map);
		if (keys.length > MAX_STORED_PROJECTS) {
			for (const stale of keys.slice(0, keys.length - MAX_STORED_PROJECTS)) {
				delete map[stale];
			}
		}
		localStorage.setItem(WORKTREE_PREFERENCE_STORAGE_KEY, JSON.stringify(map));
	} catch {
		// 隐私模式或配额不足时保留内存态即可，不阻断交互。
	}
}
