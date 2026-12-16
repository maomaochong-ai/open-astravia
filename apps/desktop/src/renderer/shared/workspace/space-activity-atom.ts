import { activeSessionAtom, projectsAtom, runningSessionPathsAtom, sessionsMapAtom } from "@shared/store/atoms";
import { waitingSessionPathsAtom } from "@shared/store/session-waiting-atoms";
import { MAIN_SPACE, type SpaceState, spacesAtom } from "@shared/store/spaces";
import { atom } from "jotai";

export interface SpaceActivity {
	readonly running: number;
	readonly waiting: number;
}

interface CachedSessionCwds {
	readonly sessionsMap: ReadonlyMap<string, readonly { readonly path: string; readonly cwd: string }[]>;
	readonly cwdByPath: ReadonlyMap<string, string>;
}

interface CachedProjectSpaces {
	readonly projects: readonly { readonly cwd: string }[];
	readonly memberships: SpaceState["projects"];
	readonly spaceByCwd: ReadonlyMap<string, string>;
}

const EMPTY: ReadonlyMap<string, SpaceActivity> = new Map();
let cachedSessionCwds: CachedSessionCwds | undefined;
let cachedProjectSpaces: CachedProjectSpaces | undefined;

/**
 * 每个工作空间「有多少会话在跑 / 有多少在等用户」。
 *
 * 侧栏的会话行、项目行与底栏工作空间按钮组都读这一份，避免三处各自判定谁在跑、谁在等。
 * 等用户处理的会话同时也在运行集合里，两个计数分别记，由界面决定先显示哪个。
 *
 * 归因链路：会话路径 → cwd（来自会话列表，另补上手边正在打开的那条）→ 项目归属 → 工作空间。
 * 项目要先解析成 cwd，因为团队会话与默认对话区都不带项目键。
 */
export const spaceActivityAtom = atom<ReadonlyMap<string, SpaceActivity>>((get) => {
	const runningPaths = get(runningSessionPathsAtom);
	const waitingPaths = get(waitingSessionPathsAtom);
	// 没有会话在跑 / 在等时直接返回共享空表：不读空间、项目、会话列表，切换工作空间时也就
	// 不会因为 selected 改变而重新扫描全部会话。
	if (runningPaths.size === 0 && waitingPaths.size === 0) return EMPTY;

	const spaces = get(spacesAtom);
	const projects = get(projectsAtom);
	const sessionsMap = get(sessionsMapAtom);
	const activeSession = get(activeSessionAtom);

	let cwdByPath: ReadonlyMap<string, string>;
	if (cachedSessionCwds?.sessionsMap === sessionsMap) {
		cwdByPath = cachedSessionCwds.cwdByPath;
	} else {
		const next = new Map<string, string>();
		for (const sessions of sessionsMap.values()) {
			for (const session of sessions) next.set(session.path, session.cwd);
		}
		cachedSessionCwds = { sessionsMap, cwdByPath: next };
		cwdByPath = next;
	}
	// 刚打开、还没回填进会话列表的会话也要能参与归因。
	const activeCwd = activeSession?.sessionPath && activeSession.cwd ? activeSession.cwd : undefined;

	let spaceByCwd: ReadonlyMap<string, string>;
	if (
		cachedProjectSpaces &&
		cachedProjectSpaces.projects === projects &&
		cachedProjectSpaces.memberships === spaces.projects
	) {
		spaceByCwd = cachedProjectSpaces.spaceByCwd;
	} else {
		const next = new Map<string, string>();
		for (const project of projects) {
			next.set(
				project.cwd,
				Object.hasOwn(spaces.projects, project.cwd) ? spaces.projects[project.cwd]! : MAIN_SPACE,
			);
		}
		cachedProjectSpaces = { projects, memberships: spaces.projects, spaceByCwd: next };
		spaceByCwd = next;
	}

	const totals = new Map<string, { running: number; waiting: number }>();
	const bump = (cwd: string | undefined, key: "running" | "waiting"): void => {
		const id = (cwd && spaceByCwd.get(cwd)) ?? MAIN_SPACE;
		const current = totals.get(id) ?? { running: 0, waiting: 0 };
		current[key] += 1;
		totals.set(id, current);
	};
	for (const path of runningPaths)
		bump(cwdByPath.get(path) ?? (path === activeSession?.sessionPath ? activeCwd : undefined), "running");
	for (const path of waitingPaths)
		bump(cwdByPath.get(path) ?? (path === activeSession?.sessionPath ? activeCwd : undefined), "waiting");
	return totals;
});
