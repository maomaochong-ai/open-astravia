import {
	DEFAULT_CONVERSATION_PROJECT_NAME,
	defaultConversationCwdAtom,
	defaultImConversationCwdAtom,
	expandedProjectsAtom,
	NO_MESSAGES_SENTINEL,
	type Project,
	type ProjectType,
	persistCachedProjects,
	projectsAtom,
	projectsInitializedAtom,
	removeArchivedSessionsAtom,
	removePinnedSessionsAtom,
	type SessionInfo,
	scheduledRecordsVersionAtom,
	scheduledSessionPathsAtom,
	sessionLoadingCwdsAtom,
	sessionsMapAtom,
} from "@shared/store/atoms";
import { forgetRemovedSessionReferences } from "@shared/store/session-reference-cleanup";
import { spaceOf } from "@shared/store/spaces";
import {
	assignWorkspaceAtom,
	PRIMARY_WORKSPACE_ID,
	selectWorkspaceAtom,
	spacesAtom,
	workspaceStateAtom,
} from "@shared/workspace/workspace-atoms";
import { getDefaultStore, useAtomValue, useSetAtom } from "jotai";
import { useCallback, useEffect, useRef } from "react";

/** firstMessage 是否可直接当展示名（排除空串与 coding-agent 占位）。 */
function isUsableFirstMessage(text: string | undefined): boolean {
	const t = (text ?? "").trim();
	return t.length > 0 && t !== NO_MESSAGES_SENTINEL;
}

// Module-level flag so auto-expand only happens once per app session
let didAutoExpand = false;

// Module-level guard so the IM session-changed subscription only runs once
// per renderer (useProjects is called from many components). The subscriber
// reloads the default "对话" project's session list whenever the sidecar
// emits a state_patch (i.e. an IM message just created or updated a session).
let imSubscribed = false;
let sessionListSubscribed = false;
/**
 * 项目列表变更广播的订阅同样每个 renderer 只装一次。它补的是「不经过本进程的写入」：
 * 插件与 Action 走主进程的 ProjectService 改项目，渲染进程这份快照不会自己发现。
 */
let projectsChangedSubscribed = false;
const sessionLoadPromises = new Map<string, Promise<void>>();
/** 在途读取期间又收到重拉请求的 cwd：本轮 listSessions 结束后再补一趟，不能丢。 */
const pendingSessionReloadCwds = new Set<string>();

/**
 * `onSessionsChanged` 每轮对话至少触发 2~3 次（turn 开始 / 结束 / auto-title），
 * 每次都要一趟全量 listSessions + 整表复制 + 全侧栏重渲染。合并成一次。
 */
const SESSION_RELOAD_DEBOUNCE_MS = 300;
const pendingSessionReloads = new Map<string, number>();

function scheduleSessionReload(cwd: string, run: (cwd: string) => void): void {
	const pending = pendingSessionReloads.get(cwd);
	if (pending !== undefined) window.clearTimeout(pending);
	pendingSessionReloads.set(
		cwd,
		window.setTimeout(() => {
			pendingSessionReloads.delete(cwd);
			run(cwd);
		}, SESSION_RELOAD_DEBOUNCE_MS),
	);
}

/** 两份会话列表在展示层面是否等价——相等时不换引用，避免下游整树重渲染。 */
function sessionListsEqual(a: readonly SessionInfo[], b: readonly SessionInfo[]): boolean {
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) {
		const left = a[i];
		const right = b[i];
		if (
			left.path !== right.path ||
			left.id !== right.id ||
			left.name !== right.name ||
			left.firstMessage !== right.firstMessage ||
			left.modifiedAt !== right.modifiedAt ||
			left.cwd !== right.cwd
		) {
			return false;
		}
	}
	return true;
}

/** 两份项目列表在展示层面是否等价——冷启动缓存命中时避免主进程对账触发多余重渲染。 */
function projectsEqual(a: readonly Project[], b: readonly Project[]): boolean {
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i += 1) {
		const left = a[i];
		const right = b[i];
		if (
			left.cwd !== right.cwd ||
			left.name !== right.name ||
			left.type !== right.type ||
			Boolean(left.isDefault) !== Boolean(right.isDefault)
		) {
			return false;
		}
	}
	return true;
}

/**
 * 项目 / 会话的**动作**集合，不订阅任何 state atom。
 *
 * `useProjects()` 被 8 处调用，其中 RootLayout 与 useSessionManager 都在里面——它们只用
 * 几个 action，却因为订阅了 `sessionsMapAtom` / `sessionLoadingCwdsAtom` 等高频 atom，
 * 导致每次会话列表回填都把整棵应用树（含侧栏）重渲染。动作内部需要的 atom 值改为调用
 * 时用 store 现读，订阅面因此降到零。
 */
export function useProjectActions() {
	const workspace = useAtomValue(workspaceStateAtom);
	const assignWorkspace = useSetAtom(assignWorkspaceAtom);
	// 新建 / 登记的项目直接落进当前分组：用户刚建完，立刻消失到别的分组里会更费解。
	const placeInCurrentWorkspace = useCallback(
		(paths: readonly string[]) => {
			if (workspace.activeId === PRIMARY_WORKSPACE_ID) return;
			assignWorkspace({ items: paths.map((id) => ({ id, kind: "project" as const })) });
		},
		[assignWorkspace, workspace.activeId],
	);
	const store = getDefaultStore();
	const setProjects = useSetAtom(projectsAtom);
	const setProjectsInitialized = useSetAtom(projectsInitializedAtom);
	const setSessionsMap = useSetAtom(sessionsMapAtom);
	const setSessionLoadingCwds = useSetAtom(sessionLoadingCwdsAtom);
	const setScheduledRecordsVersion = useSetAtom(scheduledRecordsVersionAtom);
	const setExpandedProjects = useSetAtom(expandedProjectsAtom);
	const removeArchivedSessions = useSetAtom(removeArchivedSessionsAtom);
	const removePinnedSessions = useSetAtom(removePinnedSessionsAtom);

	const loadSessions = useCallback(
		(cwd: string): Promise<void> => {
			const activeLoad = sessionLoadPromises.get(cwd);
			if (activeLoad) {
				// 在途期间到达的请求不能直接复用旧 promise：那一趟的 listSessions 已经取过快照，
				// 期间新落盘的会话（新建会话写完第一条消息、auto-title 改名）不在结果里。
				// 早先直接 return 旧 promise 把请求吃掉了，于是新建会话在侧栏消失到下一次
				// 无关事件为止——这里改成打标记，本轮结束后再补一趟。
				pendingSessionReloadCwds.add(cwd);
				return activeLoad;
			}
			setSessionLoadingCwds((prev) => new Set(prev).add(cwd));
			// 用 Promise.resolve().then 而不是立即执行的 async IIFE：后者会在下面 set() 之前就
			// 跑到第一个 await，一旦 listSessions 同步抛错，finally 会先删掉一个还不存在的条目，
			// 随后 set() 又把已结束的 promise 挂上去，之后的请求全被这个死 promise 吞掉。
			const loadPromise = Promise.resolve().then(async () => {
				try {
					// 循环而不是递归：同一轮在途期间的多次请求合并成一次补拉。
					do {
						pendingSessionReloadCwds.delete(cwd);
						const sessions = await window.astravia.session.listSessions(cwd);
						setSessionsMap((prev) => {
							// 定时 / 新建 session 的 name、以及发送瞬间写入的乐观 firstMessage，在 assistant
							// 首条落盘前磁盘可能仍是空 name + "(no messages)"。若直接覆盖会让侧栏/标题
							// 闪回「未命名会话」。用上一次已知的非空 name / 可用 firstMessage 兜底。
							const prevByPath = new Map((prev.get(cwd) ?? []).map((s) => [s.path, s]));
							const merged = sessions.map((s) => {
								const known = prevByPath.get(s.path);
								if (!known) return s;
								let next = s;
								if (!s.name && known.name) {
									next = { ...next, name: known.name };
								}
								if (!isUsableFirstMessage(s.firstMessage) && isUsableFirstMessage(known.firstMessage)) {
									next = { ...next, firstMessage: known.firstMessage };
								}
								return next;
							});
							// 内容没变就保持原引用：listSessions 被高频触发时结果往往完全一致，
							// 换引用会白白唤醒所有 useProjects() 消费者（含 RootLayout 整棵树）。
							if (sessionListsEqual(prev.get(cwd) ?? [], merged)) return prev;
							return new Map([...prev, [cwd, merged]]);
						});
					} while (pendingSessionReloadCwds.has(cwd));
				} finally {
					// 必须和上面的 while 在同一同步段里收尾：写成外层 .finally() 会多一个微任务
					// 间隔，中间到达的请求会把标记写进 set，再被这里清掉——又是同一种「吞掉」。
					pendingSessionReloadCwds.delete(cwd);
					sessionLoadPromises.delete(cwd);
					setSessionLoadingCwds((prev) => {
						const next = new Set(prev);
						next.delete(cwd);
						return next;
					});
				}
			});
			sessionLoadPromises.set(cwd, loadPromise);
			return loadPromise;
		},
		[setSessionLoadingCwds, setSessionsMap],
	);

	// 订阅在 renderer 生命周期内只装一次（模块级 guard），因此这里不能闭包捕获会变的值，
	// 需要的 cwd 一律调用时从 store 现读。
	const loadSessionsRef = useRef(loadSessions);
	loadSessionsRef.current = loadSessions;
	useEffect(() => {
		if (!imSubscribed) {
			imSubscribed = true;
			window.astravia.im.onSessionChanged(() => {
				// Claw 会话写在独立的 IM cwd 下，fs watcher 监听的也是它；
				// 桌面「对话」cwd 不会被 sidecar 写，但保留刷新以兼容历史路径。
				const imCwd = store.get(defaultImConversationCwdAtom);
				if (imCwd) void loadSessionsRef.current(imCwd);
				const cwd = store.get(defaultConversationCwdAtom);
				if (cwd && cwd !== imCwd) void loadSessionsRef.current(cwd);
			});
		}
		if (!sessionListSubscribed) {
			sessionListSubscribed = true;
			window.astravia.session.onSessionsChanged(({ cwd, sessionPath, session }) => {
				if (session && isUsableFirstMessage(session.firstMessage)) {
					setSessionsMap((prev) => {
						const sessions = prev.get(cwd) ?? [];
						const existingIndex = sessions.findIndex((item) => item.path === sessionPath);
						const nextSessions = sessions.slice();
						if (existingIndex === -1) {
							nextSessions.unshift({
								id: session.id,
								path: sessionPath,
								cwd: session.cwd,
								firstMessage: session.firstMessage,
								modifiedAt: session.modifiedAt,
							});
						} else {
							const existing = nextSessions[existingIndex];
							nextSessions[existingIndex] = {
								...existing,
								firstMessage: isUsableFirstMessage(existing.firstMessage)
									? existing.firstMessage
									: session.firstMessage,
								modifiedAt: Math.max(existing.modifiedAt, session.modifiedAt),
							};
						}
						return new Map([...prev, [cwd, nextSessions]]);
					});
				}
				// 上面已经就地补过了；全量重拉合并到一次，别每个事件都拉一趟。
				scheduleSessionReload(cwd, (target) => void loadSessionsRef.current(target));
			});
		}
		// Intentionally no cleanup: the listener lives for the renderer's
		// lifetime, mirroring the singleton-style hooks (useAppInit, etc.).
		// loadSessionsRef 刻意不进 deps：订阅只装一次，靠 ref 拿最新闭包。
	}, [setSessionsMap, store]);

	const refreshProjects = useCallback(async () => {
		try {
			// Read project list from app-specific config file (not shared with CLI)
			const config = await window.astravia.config.get();
			const entries = config.projects.map((entry) => ({ cwd: entry.path, name: entry.name, sessionCount: 0 }));

			// Read meta.json for each project in parallel to determine type
			const metaResults = await Promise.all(
				entries.map(async (entry) => {
					const meta = await window.astravia.project.readMeta(entry.cwd);
					const rawType = meta?.type as string | undefined;
					const type: ProjectType = rawType === "batch" ? rawType : "normal";
					return { ...entry, type };
				}),
			);

			// 虚拟注入默认「对话」项目，置于最前，且过滤掉用户误手动加入的同名条目。
			const defaultCwd = config.defaultConversationCwd ?? "";
			const filtered = defaultCwd ? metaResults.filter((p) => p.cwd !== defaultCwd) : metaResults;
			const all: Project[] = defaultCwd
				? [
						{
							cwd: defaultCwd,
							name: DEFAULT_CONVERSATION_PROJECT_NAME,
							sessionCount: 0,
							type: "normal" as const,
							isDefault: true,
						},
						...filtered,
					]
				: filtered;
			setProjects((prev) => (projectsEqual(prev, all) ? prev : all));
			persistCachedProjects(all);

			// 首屏只加载默认会话与已展开项目；其它项目在展开时局部加载。
			const projectCwds = new Set(all.map((project) => project.cwd));
			const cwdsToLoad = new Set([...store.get(expandedProjectsAtom)].filter((cwd) => projectCwds.has(cwd)));
			if (defaultCwd) cwdsToLoad.add(defaultCwd);

			if (!didAutoExpand && all.length > 0) {
				didAutoExpand = true;
				setExpandedProjects(new Set<string>([all[0].cwd]));
				cwdsToLoad.add(all[0].cwd);
			}
			for (const cwd of cwdsToLoad) void loadSessions(cwd);
		} finally {
			setProjectsInitialized(true);
		}
	}, [loadSessions, setExpandedProjects, setProjects, setProjectsInitialized, store]);

	// 订阅只装一次，靠 ref 拿到最新的 refreshProjects（与上面的会话订阅同一套写法）。
	const refreshProjectsRef = useRef(refreshProjects);
	refreshProjectsRef.current = refreshProjects;
	useEffect(() => {
		if (projectsChangedSubscribed) return;
		projectsChangedSubscribed = true;
		window.astravia.config.onProjectsChanged(() => {
			void refreshProjectsRef.current();
		});
		// 同上：刻意不退订，订阅与 renderer 同寿命。
	}, []);

	/** Create a new project directory in workspace and register it; returns resolved cwd. */
	const createProject = useCallback(
		async (name: string): Promise<string> => {
			const entry = await window.astravia.project.create({ name });
			await refreshProjects();
			setExpandedProjects((prev) => new Set([...prev, entry.path]));
			placeInCurrentWorkspace([entry.path]);
			return entry.path;
		},
		[placeInCurrentWorkspace, refreshProjects, setExpandedProjects],
	);

	/**
	 * 登记一个已存在的目录。
	 *
	 * `path` 既可以是本地绝对路径，也可以是远程项目的 `ssh://<hostId>/<路径>`——
	 * 两者走同一个服务，校验、授权根登记和变更广播才不会有两套行为。
	 *
	 * `name` 是侧边栏里显示的名字：远程目录常是 `app`、`wwwroot` 这类通用名，
	 * 不传时主进程回退到目录名；已登记过的路径不会因为再次打开而改名。
	 */
	const openProjectPath = useCallback(
		async (path: string, { name }: { name?: string } = {}): Promise<string> => {
			// 先取快照再登记：open 之后新项目必然在列表里，就分不出「刚登记的」与「早就有的」了。
			const before = await window.astravia.project.list();
			const known = new Set([...before.projects, ...before.archivedProjects].map((project) => project.path));
			const entry = await window.astravia.project.open({ path, name });
			const resolvedPath = entry.path;
			await refreshProjects();
			const state = store.get(spacesAtom);
			if (known.has(resolvedPath)) {
				// 已登记过的项目保持它原来的空间：再次打开只是去用它，不是把它搬到当前空间，
				// 否则它在原空间里会凭空消失，看着就像串了空间。
				store.set(selectWorkspaceAtom, spaceOf(state, { kind: "project", key: resolvedPath }));
			} else {
				placeInCurrentWorkspace([resolvedPath]);
			}
			setExpandedProjects((prev) => new Set([...prev, resolvedPath]));
			await loadSessions(resolvedPath);
			return resolvedPath;
		},
		[loadSessions, placeInCurrentWorkspace, refreshProjects, setExpandedProjects, store],
	);

	/** Open an existing directory and register it */
	const openProject = useCallback(async () => {
		const cwd = await window.astravia.dialog.selectFolder();
		if (!cwd) return null;
		return openProjectPath(cwd);
	}, [openProjectPath]);

	const expandProject = useCallback(
		(cwd: string) => {
			setExpandedProjects((prev) => {
				if (prev.has(cwd)) return prev;
				void loadSessions(cwd);
				const next = new Set(prev);
				next.add(cwd);
				return next;
			});
		},
		[setExpandedProjects, loadSessions],
	);

	const collapseProject = useCallback(
		(cwd: string) => {
			setExpandedProjects((prev) => {
				if (!prev.has(cwd)) return prev;
				const next = new Set(prev);
				next.delete(cwd);
				return next;
			});
		},
		[setExpandedProjects],
	);

	const toggleProject = useCallback(
		(cwd: string) => {
			setExpandedProjects((prev) => {
				if (prev.has(cwd)) {
					const next = new Set(prev);
					next.delete(cwd);
					return next;
				}
				void loadSessions(cwd);
				const next = new Set(prev);
				next.add(cwd);
				return next;
			});
		},
		[setExpandedProjects, loadSessions],
	);

	const removeProject = useCallback(
		async (cwd: string) => {
			// 默认「对话」项目不允许从列表中移除。
			if (cwd === store.get(defaultConversationCwdAtom)) return;
			await window.astravia.project.remove(cwd);
			// 项目已不存在：把这条归属写回主分组（即删掉记录），不留悬空项。
			assignWorkspace({ groupId: PRIMARY_WORKSPACE_ID, items: [{ id: cwd, kind: "project" }] });
			await refreshProjects();
		},
		[assignWorkspace, refreshProjects, store],
	);

	const archiveProject = useCallback(
		async (cwd: string) => {
			if (cwd === store.get(defaultConversationCwdAtom)) return;
			await window.astravia.project.archive(cwd);
			await refreshProjects();
		},
		[refreshProjects, store],
	);

	const unarchiveProject = useCallback(
		async (cwd: string) => {
			await window.astravia.project.unarchive(cwd);
			await refreshProjects();
		},
		[refreshProjects],
	);

	const deleteArchivedProject = useCallback(async (cwd: string) => {
		await window.astravia.project.remove(cwd);
	}, []);

	const deleteSession = useCallback(
		async (_cwd: string, sessionPath: string) => {
			await window.astravia.session.delete(sessionPath);
			forgetRemovedSessionReferences(store, [sessionPath]);
			removePinnedSessions([sessionPath]);
			removeArchivedSessions([sessionPath]);
			// 自动化的执行记录与绑定关系由主进程在删除会话时一并处理；这里只驱动
			// 正在展示的执行历史重新拉取。
			if (store.get(scheduledSessionPathsAtom).has(sessionPath)) {
				setScheduledRecordsVersion((v) => v + 1);
			}
			setSessionsMap((prev) => {
				// 「对话」项目下的 session.cwd 是 per-session 子目录，但
				// sessionsMap 的 key 仍是项目根。这里不再用传入的 cwd 反查，而是
				// 遍历所有桶把命中 sessionPath 的条目摘掉，避免侧栏不刷新。
				const next = new Map(prev);
				for (const [key, sessions] of prev) {
					const filtered = sessions.filter((s) => s.path !== sessionPath);
					if (filtered.length !== sessions.length) next.set(key, filtered);
				}
				return next;
			});
		},
		[removeArchivedSessions, removePinnedSessions, setSessionsMap, store, setScheduledRecordsVersion],
	);

	/**
	 * 保证本地 sessionsMap 有该 session 条目。
	 * - 不存在：插入（用于首条 prompt 发出时，JSONL 尚未含用户消息）。
	 * - 已存在但 name/firstMessage 仍是空或 "(no messages)"：用 info 补齐，
	 *   避免侧栏/标题卡在「未命名会话」（openSession 后 listSessions 常先写占位行）。
	 * 已有真实 name 的条目不覆盖。
	 */
	const ensureLocalSession = useCallback(
		(cwd: string, info: SessionInfo) => {
			const newlyAdded: string[] = [];
			setSessionsMap((prev) => {
				const sessions = prev.get(cwd) ?? [];
				const idx = sessions.findIndex((s) => s.path === info.path);
				if (idx < 0) {
					if (!newlyAdded.includes(info.path)) newlyAdded.push(info.path);
					const next = new Map(prev);
					next.set(cwd, [...sessions, info]);
					return next;
				}
				const existing = sessions[idx];
				const patchFirst = !isUsableFirstMessage(existing.firstMessage) && isUsableFirstMessage(info.firstMessage);
				const patchName = !existing.name && !!info.name;
				if (!patchFirst && !patchName) {
					// 仍刷新 modifiedAt，让侧栏排序贴近「刚发过消息」。
					if (info.modifiedAt <= existing.modifiedAt) return prev;
					const updated = sessions.slice();
					updated[idx] = { ...existing, modifiedAt: info.modifiedAt };
					const next = new Map(prev);
					next.set(cwd, updated);
					return next;
				}
				const updated = sessions.slice();
				updated[idx] = {
					...existing,
					firstMessage: patchFirst ? info.firstMessage : existing.firstMessage,
					name: patchName ? info.name : existing.name,
					modifiedAt: Math.max(existing.modifiedAt, info.modifiedAt),
				};
				const next = new Map(prev);
				next.set(cwd, updated);
				return next;
			});
			// 只处理这一轮新出现的会话：已有会话保留原归属。
			if (newlyAdded.length > 0 && workspace.activeId !== PRIMARY_WORKSPACE_ID) {
				assignWorkspace({ items: newlyAdded.map((id) => ({ id, kind: "session" as const })) });
			}
		},
		[assignWorkspace, setSessionsMap, workspace.activeId],
	);

	const applyLocalRename = useCallback(
		(cwd: string, sessionPath: string, name: string) => {
			setSessionsMap((prev) => {
				const next = new Map(prev);
				const sessions = next.get(cwd);
				if (sessions) {
					next.set(
						cwd,
						sessions.map((s) => (s.path === sessionPath ? { ...s, name } : s)),
					);
				}
				return next;
			});
		},
		[setSessionsMap],
	);

	const renameSession = useCallback(
		async (cwd: string, sessionPath: string, name: string) => {
			await window.astravia.session.rename(sessionPath, name);
			applyLocalRename(cwd, sessionPath, name);
		},
		[applyLocalRename],
	);

	return {
		refreshProjects,
		loadSessions,
		createProject,
		openProject,
		openProjectPath,
		removeProject,
		archiveProject,
		unarchiveProject,
		deleteArchivedProject,
		expandProject,
		collapseProject,
		toggleProject,
		deleteSession,
		renameSession,
		applyLocalRename,
		ensureLocalSession,
		removeArchivedSessions,
		removePinnedSessions,
	};
}

/**
 * 动作 + 项目/会话状态。只给真的要渲染列表的调用方用（侧栏面板）；
 * 只需要动作的地方用 {@link useProjectActions}，避免被高频 atom 唤醒。
 */
export function useProjects() {
	const actions = useProjectActions();
	const projects = useAtomValue(projectsAtom);
	const projectsInitialized = useAtomValue(projectsInitializedAtom);
	const sessionsMap = useAtomValue(sessionsMapAtom);
	const sessionLoadingCwds = useAtomValue(sessionLoadingCwdsAtom);
	const expandedProjects = useAtomValue(expandedProjectsAtom);

	return {
		...actions,
		projects,
		projectsInitialized,
		sessionsMap,
		sessionLoadingCwds,
		expandedProjects,
	};
}
