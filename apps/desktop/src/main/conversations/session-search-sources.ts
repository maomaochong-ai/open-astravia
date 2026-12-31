import { readFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { UNAVAILABLE_RUNTIME_SESSION_ACCESS } from "../../shared/session-access.js";
import { getProject } from "../batch-tasks/batch-task-storage.js";
import {
	DEFAULT_CONVERSATION_CWD,
	DEFAULT_IM_CONVERSATION_CWD,
	readDesktopConfig,
} from "../config/desktop-config-store.js";
import { isConversationCwd, resolveSessionDirForCwd, resolveSessionListCwd } from "./session-paths.js";
import type { SessionSearchSource } from "./session-search-service.js";

export async function listDesktopSessionSearchSources(): Promise<SessionSearchSource[]> {
	const config = await readDesktopConfig();
	const sources: SessionSearchSource[] = [
		{
			cwd: DEFAULT_CONVERSATION_CWD,
			kind: "conversation",
			sessionDir: resolveSessionDirForCwd(DEFAULT_CONVERSATION_CWD),
		},
		{
			cwd: DEFAULT_IM_CONVERSATION_CWD,
			kind: "claw",
			sessionDir: resolveSessionDirForCwd(DEFAULT_IM_CONVERSATION_CWD),
		},
	];
	for (const { path, name } of config.projects) {
		let batch = false;
		try {
			const meta: unknown = JSON.parse(await readFile(join(path, ".astravia", "meta.json"), "utf8"));
			batch = typeof meta === "object" && meta !== null && Reflect.get(meta, "type") === "batch";
		} catch {
			/* Missing project metadata denotes a regular project. */
		}
		if (!batch) {
			sources.push({ cwd: path, kind: "project", name });
			continue;
		}
		// Read only registered projects; discovery can auto-register folders and must not run during search.
		const project = await getProject(path);
		if (!project) continue;
		const tasks = project.tasks.filter((task) => task.sessionPath);
		sources.push({
			cwd: path,
			kind: "batch",
			name: project.name,
			sessions: tasks.flatMap((task) =>
				task.sessionPath
					? [
							{
								id: task.id,
								path: task.sessionPath,
								cwd: task.cwd,
								name: task.name || undefined,
								firstMessage: task.name || task.id,
								modifiedAt: task.updatedAt,
								access: UNAVAILABLE_RUNTIME_SESSION_ACCESS,
							},
						]
					: [],
			),
			executionModeByPath: new Map(
				tasks.flatMap((task) =>
					task.sessionPath && task.executionMode ? [[resolve(task.sessionPath), task.executionMode] as const] : [],
				),
			),
		});
	}
	return [...new Map(sources.map((source) => [resolve(source.cwd), source])).values()];
}

function isWithin(child: string, parent: string): boolean {
	const rel = relative(resolve(parent), resolve(child));
	return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/** 只要列出来的一个会话：`cwd` 取自会话头，读不出来（文件已删除或损坏）时为 undefined。 */
export interface WatchedSessionLocation {
	readonly path: string;
	readonly cwd: string | undefined;
}

/**
 * 只列「进行中 / 最近打开」这几个会话时，不列任何目录——列目录会完整读取并解析其中每个会话文件，
 * 冷启动后第一次打开启动器就要占满一个核好几秒。用会话头里的 cwd（唯一可靠的归属来源，见
 * session.ts 的 LIST_RUNNING_CWDS）找到每个会话所属的来源，只读这几个文件。
 *
 * 会话头都读不出来的，列目录同样列不出来，直接略过。
 * 批量任务的会话列表本来就随来源内联、不读目录，始终保留。
 */
export function narrowSessionSearchSources(
	sources: readonly SessionSearchSource[],
	watched: readonly WatchedSessionLocation[],
): SessionSearchSource[] {
	const owns = (source: SessionSearchSource, cwd: string): boolean => {
		switch (source.kind) {
			case "conversation":
				return isConversationCwd(cwd);
			case "claw":
				return isWithin(cwd, DEFAULT_IM_CONVERSATION_CWD);
			default:
				// worktree 里运行的会话归它的项目。
				return resolve(resolveSessionListCwd(cwd)) === resolve(source.cwd);
		}
	};
	return sources.flatMap((source) => {
		if (source.kind === "batch") return [source];
		const sessionPaths = watched.flatMap(({ path, cwd }) => (cwd !== undefined && owns(source, cwd) ? [path] : []));
		return sessionPaths.length > 0 ? [{ ...source, sessionPaths }] : [];
	});
}
