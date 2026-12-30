import { isSshProjectUri } from "@astravia/ssh-transport/project-uri";
import type {
	Disposable,
	PluginProject,
	PluginProjectsApi,
	PluginSpace,
	PluginSpacesApi,
} from "@astravia-org/plugin-sdk";
import type { InstalledPlugin } from "@preload/api";
import { i18n } from "@shared/i18n";
import { isSubPath, pathBasename } from "@shared/lib/utils";
import { conversationBucketCwd, defaultConversationCwdAtom } from "@shared/store/atoms";
import { MAIN_SPACE, type SpaceState, spaceOf, spacesAtom } from "@shared/store/spaces";
import { getDefaultStore } from "jotai";
import { createPluginPermissionApi } from "./plugin-permissions";
import { logPluginRuntimeError } from "./plugin-runtime-log";

function mainSpace(): PluginSpace {
	return { id: MAIN_SPACE, name: i18n.t("project:spaces.main"), isMain: true };
}

function toPluginSpaces(state: SpaceState): PluginSpace[] {
	return [mainSpace(), ...state.spaces.map(({ id, name }) => ({ id, name, isMain: false }))];
}

function selectedSpace(state: SpaceState): PluginSpace {
	return toPluginSpaces(state).find((space) => space.id === state.selected) ?? mainSpace();
}

async function readProjects(): Promise<PluginProject[]> {
	const snapshot = await window.astravia.project.list();
	const store = getDefaultStore();
	const spaces = store.get(spacesAtom);
	const defaultCwd = store.get(defaultConversationCwdAtom);
	const toProject = (entry: { path: string; name?: string }, archived: boolean): PluginProject => ({
		cwd: entry.path,
		name: entry.name?.trim() || pathBasename(entry.path) || entry.path,
		location: isSshProjectUri(entry.path) ? "ssh" : "local",
		archived,
		spaceId: spaceOf(spaces, { kind: "project", key: entry.path }),
	});
	// 默认「对话」目录不是项目；用户手动把它加进列表时，侧边栏同样不列。
	return [
		...snapshot.projects.map((entry) => toProject(entry, false)),
		...snapshot.archivedProjects.map((entry) => toProject(entry, true)),
	].filter((project) => project.cwd !== defaultCwd);
}

/** 目录所属的项目：取包含它的最内层项目。落在默认「对话」目录里的不属于任何项目。 */
function innermostProject(projects: readonly PluginProject[], cwd: string, defaultCwd: string): PluginProject | null {
	let match: PluginProject | null = null;
	for (const project of projects) {
		if (isSubPath(cwd, project.cwd) && (!match || project.cwd.length > match.cwd.length)) match = project;
	}
	if (match && defaultCwd && isSubPath(cwd, defaultCwd) && defaultCwd.length > match.cwd.length) return null;
	return match;
}

async function resolveProject(cwd: string): Promise<PluginProject | null> {
	if (typeof cwd !== "string" || cwd.trim().length === 0) return null;
	const projects = await readProjects();
	const defaultCwd = getDefaultStore().get(defaultConversationCwdAtom);
	// 旧版 worktree 建在项目目录之外，先看会话列表记下的归属，再按路径包含关系找。
	const direct = innermostProject(projects, conversationBucketCwd(cwd, defaultCwd), defaultCwd);
	if (direct || isSshProjectUri(cwd) || (defaultCwd && isSubPath(cwd, defaultCwd))) return direct;
	const worktree = await window.astravia.worktrees.describeSession(cwd).catch(() => null);
	return worktree ? innermostProject(projects, worktree.projectCwd, defaultCwd) : null;
}

export function createPluginProjectsApi(plugin: InstalledPlugin, disposers: Array<() => void>): PluginProjectsApi {
	const permissions = createPluginPermissionApi(plugin);
	return {
		list: async (options) => {
			permissions.require("projects.read");
			const projects = await readProjects();
			return projects.filter(
				(project) =>
					(options?.includeArchived === true || !project.archived) &&
					(options?.spaceId === undefined || project.spaceId === options.spaceId),
			);
		},
		resolve: async (cwd) => {
			permissions.require("projects.read");
			return resolveProject(cwd);
		},
		onDidChange: (listener) => {
			permissions.require("projects.read");
			// 归属变化只发生在渲染进程，增删改名来自主进程广播，两路都通知。
			const store = getDefaultStore();
			let memberships = store.get(spacesAtom).projects;
			const stopSpaces = store.sub(spacesAtom, () => {
				const next = store.get(spacesAtom).projects;
				if (sameEntries(memberships, next)) return;
				memberships = next;
				invokeListener(plugin, "projects", listener);
			});
			const stopProjects = window.astravia.config.onProjectsChanged(() =>
				invokeListener(plugin, "projects", listener),
			);
			return trackedDisposable(disposers, () => {
				stopSpaces();
				stopProjects();
			});
		},
	};
}

export function createPluginSpacesApi(plugin: InstalledPlugin, disposers: Array<() => void>): PluginSpacesApi {
	const permissions = createPluginPermissionApi(plugin);
	const store = getDefaultStore();
	return {
		list: async () => {
			permissions.require("projects.read");
			return toPluginSpaces(store.get(spacesAtom));
		},
		getSelected: () => {
			permissions.require("projects.read");
			return selectedSpace(store.get(spacesAtom));
		},
		onDidChange: (listener) => {
			permissions.require("projects.read");
			const keyOf = () => JSON.stringify(store.get(spacesAtom).spaces.map(({ id, name }) => [id, name]));
			let key = keyOf();
			const stop = store.sub(spacesAtom, () => {
				const next = keyOf();
				if (next === key) return;
				key = next;
				invokeListener(plugin, "spaces", listener);
			});
			return trackedDisposable(disposers, stop);
		},
		onDidSelect: (listener) => {
			permissions.require("projects.read");
			let selected = store.get(spacesAtom).selected;
			const stop = store.sub(spacesAtom, () => {
				const state = store.get(spacesAtom);
				if (state.selected === selected) return;
				selected = state.selected;
				invokeListener(plugin, "space-selection", () => listener(selectedSpace(state)));
			});
			return trackedDisposable(disposers, stop);
		},
	};
}

function sameEntries(left: Readonly<Record<string, string>>, right: Readonly<Record<string, string>>): boolean {
	const keys = Object.keys(left);
	return keys.length === Object.keys(right).length && keys.every((key) => left[key] === right[key]);
}

/** 监听器跑在宿主的 store 通知里：插件抛错只记日志，不能中断其他订阅者。 */
function invokeListener(plugin: InstalledPlugin, source: string, listener: () => void): void {
	try {
		listener();
	} catch (error) {
		logPluginRuntimeError(
			"plugin change listener failed",
			{ pluginId: plugin.id, pluginVersion: plugin.activeVersion, stage: "change-listener", source },
			error,
		);
	}
}

function trackedDisposable(disposers: Array<() => void>, stop: () => void): Disposable {
	let active = true;
	const dispose = () => {
		if (!active) return;
		active = false;
		stop();
	};
	disposers.push(dispose);
	return { dispose };
}
