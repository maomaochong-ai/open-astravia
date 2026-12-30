import { parseProjectLocation } from "@astravia/ssh-transport";
import { getFileExplorerEntryNameIssue } from "../../preload/file-explorer-entry-name.js";
import type { DesktopConfig, DesktopConfigUpdater, ProjectEntry } from "../config/desktop-config-store.js";
import { sameProjectPath } from "./project-path.js";

export interface ProjectServiceDependencies {
	readonly allowProjectRoot: (path: string) => void;
	readonly createDirectory: (path: string) => Promise<void>;
	/** 本机这个路径上有没有任何东西；判断不了时抛错，不能当成「没有」。 */
	readonly pathExists: (path: string) => Promise<boolean>;
	readonly readConfig: () => Promise<DesktopConfig>;
	readonly updateConfig: (update: DesktopConfigUpdater) => Promise<DesktopConfig>;
	/**
	 * 这个 hostId 是否对应一台已登记的 SSH 主机。
	 *
	 * 注册时就要挡住未知主机：放进去的条目在侧边栏看起来和正常项目一样，点开才发现
	 * 永远连不上，而那时已经看不出它指向的是一台早就被删掉的主机。
	 */
	readonly isKnownSshHost: (hostId: string) => Promise<boolean>;
	/** 项目从列表移除（含归档区）并落盘后调用；自动化据此暂停以它为目标的任务。 */
	readonly onRemoved?: (path: string) => void;
	/**
	 * 项目列表落盘后通知渲染进程重读。写入与广播必须成对，否则侧边栏会停在旧快照上
	 * （插件/Action 改完项目要等重启才可见），所以统一走 {@link ProjectService.commit}。
	 */
	readonly broadcastChanged: () => void;
	/**
	 * 这个路径当前是不是一个**已存在的非目录**（文件、软链等）。用于挡住「把文件注册成
	 * 项目」——不存在的路径仍然放行，`open` 本来就允许登记一个还没建出来的目录。
	 */
	readonly isExistingNonDirectory: (path: string) => Promise<boolean>;
}

export type ProjectCreateNewResult =
	| { readonly status: "created"; readonly project: ProjectEntry }
	| { readonly status: "exists" | "invalid_name" };

export interface ProjectListSnapshot {
	readonly workspacePath: string;
	readonly projects: readonly ProjectEntry[];
	readonly archivedProjects: readonly ProjectEntry[];
}

function isAbsolutePath(path: string): boolean {
	return path.startsWith("/") || /^[a-zA-Z]:[\\/]/.test(path) || path.startsWith("\\\\");
}

/** 这个项目标识指向远程主机吗。远程项目的 path 是 `ssh://<hostId>/<路径>`。 */
function resolveLocation(path: string): ReturnType<typeof parseProjectLocation> {
	try {
		return parseProjectLocation(path);
	} catch {
		// 畸形的 ssh:// 串不能当成本地相对路径放行，否则会落到本机某个同名目录上。
		throw new Error(`Invalid project path: ${path}`);
	}
}

function joinPath(base: string, name: string): string {
	const separator = base.includes("\\") ? "\\" : "/";
	return `${base.replace(/[\\/]+$/, "")}${separator}${name}`;
}

function pathBasename(path: string): string {
	const normalized = path.replace(/[\\/]+$/, "");
	const parts = normalized.split(/[\\/]/);
	return parts[parts.length - 1] || path;
}

function findProject(entries: readonly ProjectEntry[], path: string): ProjectEntry | undefined {
	return entries.find((entry) => sameProjectPath(entry.path, path));
}

function assertProjectName(name: string): string {
	const trimmed = name.trim();
	if (trimmed.length === 0 || trimmed === "." || trimmed === ".." || trimmed.includes("/") || trimmed.includes("\\")) {
		throw new Error("Invalid project name.");
	}
	return trimmed;
}

const MAX_PROJECT_NAME_LENGTH = 100;

export class ProjectService {
	constructor(private readonly dependencies: ProjectServiceDependencies) {}

	/** 唯一的写路径：落盘 + 广播。任何改动项目列表的地方都必须经由它。 */
	private async commit(update: DesktopConfigUpdater): Promise<DesktopConfig> {
		const config = await this.dependencies.updateConfig(update);
		this.dependencies.broadcastChanged();
		return config;
	}

	async list(): Promise<ProjectListSnapshot> {
		const config = await this.dependencies.readConfig();
		return {
			workspacePath: config.workspacePath,
			projects: config.projects.map((entry) => ({ ...entry })),
			archivedProjects: config.archivedProjects.map((entry) => ({ ...entry })),
		};
	}

	async create(name: string, path?: string): Promise<ProjectEntry> {
		const normalizedName = assertProjectName(name);
		const config = await this.dependencies.readConfig();
		const projectPath = path?.trim() ? path.trim() : joinPath(config.workspacePath, normalizedName);
		// 「新建项目」是在本地工作区里造一个目录；远端主机上没有这个工作区的概念，
		// 要登记远端已有目录走 open。
		if (resolveLocation(projectPath).kind === "ssh") {
			throw new Error("Remote projects must be registered with open(), not create().");
		}
		if (!isAbsolutePath(projectPath)) throw new Error("Project path must be absolute.");

		await this.dependencies.createDirectory(projectPath);
		let changed = false;
		await this.dependencies.updateConfig((current) => {
			const projects = current.projects.map((entry) => ({ ...entry }));
			const archivedProjects = current.archivedProjects.map((entry) => ({ ...entry }));
			if (!findProject(projects, projectPath) && !findProject(archivedProjects, projectPath)) {
				projects.push({ path: projectPath, name: normalizedName });
				changed = true;
			}
			return changed ? { ...current, projects, archivedProjects } : current;
		});
		if (changed) this.dependencies.broadcastChanged();
		this.dependencies.allowProjectRoot(projectPath);
		return { path: projectPath, name: normalizedName };
	}

	/**
	 * 在默认工作目录里新建项目，同名文件夹已存在时不沿用。
	 *
	 * 给手机用：那边看不到电脑上的文件夹，{@link create} 直接沿用已有目录的行为会让用户
	 * 以为拿到的是空项目（ADR-0227）。
	 */
	async createNew(name: string): Promise<ProjectCreateNewResult> {
		const trimmed = name.trim();
		const config = await this.dependencies.readConfig();
		const windows = /^[a-zA-Z]:|^\\\\/.test(config.workspacePath);
		if (trimmed.length > MAX_PROJECT_NAME_LENGTH || getFileExplorerEntryNameIssue(trimmed, { windows })) {
			return { status: "invalid_name" };
		}
		const path = joinPath(config.workspacePath, trimmed);
		// 目录已被删掉、但列表或归档里还登记着的项目也算占用，否则会悄悄接上旧项目的会话。
		if (
			findProject(config.projects, path) ||
			findProject(config.archivedProjects, path) ||
			(await this.dependencies.pathExists(path))
		) {
			return { status: "exists" };
		}
		return { status: "created", project: await this.create(trimmed) };
	}

	async open(path: string, name?: string): Promise<ProjectEntry> {
		const location = resolveLocation(path);
		if (location.kind === "ssh") {
			// 主机不存在时立刻拒绝，而不是留下一条永远打不开的条目。
			if (!(await this.dependencies.isKnownSshHost(location.hostId))) {
				throw new Error(`Unknown SSH host: ${location.hostId}`);
			}
		} else if (!isAbsolutePath(path)) {
			throw new Error("Project path must be absolute.");
		}
		// 项目必须是目录。放进来一个文件不会当场报错，而是等到有人去 readdir 它时才炸
		// （ENOTDIR），且从此每次扫描都炸一次——现场就出现过一个 v1 时代的 `x.astravia-design`
		// **文件**被登记成项目，之后每轮项目扫描都刷一条主进程 error。
		if (await this.dependencies.isExistingNonDirectory(path)) {
			throw new Error("Project path must be a directory.");
		}
		const entry = { path, name: name?.trim() || pathBasename(path) };
		await this.commit((current) => {
			const projects = current.projects.map((item) => ({ ...item }));
			const archivedProjects = current.archivedProjects
				.filter((item) => !sameProjectPath(item.path, path))
				.map((item) => ({ ...item }));
			if (!findProject(projects, path)) projects.push(entry);
			return { ...current, projects, archivedProjects };
		});
		this.dependencies.allowProjectRoot(path);
		return entry;
	}

	async rename(path: string, name: string): Promise<ProjectEntry> {
		let renamed: ProjectEntry | undefined;
		await this.commit((current) => {
			const projects = current.projects.map((entry) => ({ ...entry }));
			const archivedProjects = current.archivedProjects.map((entry) => ({ ...entry }));
			const entry = findProject(projects, path) ?? findProject(archivedProjects, path);
			if (!entry) throw new Error(`Project not found: ${path}`);
			entry.name = name;
			renamed = { ...entry };
			return { ...current, projects, archivedProjects };
		});
		return renamed!;
	}

	async archive(path: string): Promise<void> {
		await this.commit((current) => {
			const entry = findProject(current.projects, path);
			if (!entry) throw new Error(`Active project not found: ${path}`);
			const projects = current.projects
				.filter((item) => !sameProjectPath(item.path, path))
				.map((item) => ({ ...item }));
			const archivedProjects = current.archivedProjects.map((item) => ({ ...item }));
			if (!findProject(archivedProjects, path)) archivedProjects.push({ ...entry });
			return { ...current, projects, archivedProjects };
		});
	}

	async unarchive(path: string): Promise<void> {
		await this.commit((current) => {
			const entry = findProject(current.archivedProjects, path);
			if (!entry) throw new Error(`Archived project not found: ${path}`);
			const archivedProjects = current.archivedProjects
				.filter((item) => !sameProjectPath(item.path, path))
				.map((item) => ({ ...item }));
			const projects = current.projects.map((item) => ({ ...item }));
			if (!findProject(projects, path)) projects.push({ ...entry });
			return { ...current, projects, archivedProjects };
		});
		this.dependencies.allowProjectRoot(path);
	}

	async remove(path: string): Promise<void> {
		await this.commit((current) => {
			const projects = current.projects
				.filter((item) => !sameProjectPath(item.path, path))
				.map((item) => ({ ...item }));
			const archivedProjects = current.archivedProjects
				.filter((item) => !sameProjectPath(item.path, path))
				.map((item) => ({ ...item }));
			if (
				projects.length === current.projects.length &&
				archivedProjects.length === current.archivedProjects.length
			) {
				throw new Error(`Project not found: ${path}`);
			}
			return { ...current, projects, archivedProjects };
		});
		this.dependencies.onRemoved?.(path);
	}
}
