import type { Disposable } from "./disposable.js";

/**
 * A project in the sidebar: a folder the user added to Astravia, local or over SSH.
 *
 * Not to be confused with a **space** ({@link PluginSpace}), which only groups projects,
 * or a **workspace view**, which is a full page contributed by a plugin.
 */
export interface PluginProject {
	/**
	 * Absolute working directory, and the project's only identifier. Pass it as is to
	 * `conversation.createSession`, `command.run` or `fs`; SSH projects use an `ssh://` URI.
	 * Compare it as an opaque string. Moving the folder makes it a different project.
	 */
	readonly cwd: string;
	/** Name shown in the sidebar. Never empty. */
	readonly name: string;
	readonly location: "local" | "ssh";
	readonly archived: boolean;
	/** Space the project belongs to; `"main"` for the main space. */
	readonly spaceId: string;
}

export interface PluginProjectListOptions {
	/** Only projects of this space. */
	readonly spaceId?: string;
	/** Also return archived projects. Defaults to `false`. */
	readonly includeArchived?: boolean;
}

/**
 * Read-only view of the user's projects. Requires `projects.read` and Plugin API `^2.23.0`.
 *
 * Knowing a project does not grant access to its files: `fs`, `command` and
 * `conversation` still check their own permissions.
 */
export interface PluginProjectsApi {
	/** Projects in sidebar order, archived ones last. The built-in conversation area is not a project. */
	list(options?: PluginProjectListOptions): Promise<readonly PluginProject[]>;
	/**
	 * The project a directory belongs to: the project itself, a folder inside it, or a Git
	 * worktree of one of its conversations. `null` when it is in none, such as a plain conversation.
	 */
	resolve(cwd: string): Promise<PluginProject | null>;
	/** Fired when projects are added, removed, renamed, archived or moved between spaces. Call `list()` again. */
	onDidChange(listener: () => void): Disposable;
}

/** A space (工作空间): a named group of projects the user switches between at the bottom of the sidebar. */
export interface PluginSpace {
	/** Stable identifier; survives renaming. */
	readonly id: string;
	readonly name: string;
	/** The main space always exists, comes first, and holds everything not assigned elsewhere. */
	readonly isMain: boolean;
}

/** Read-only view of the user's spaces. Requires `projects.read` and Plugin API `^2.23.0`. */
export interface PluginSpacesApi {
	list(): Promise<readonly PluginSpace[]>;
	/**
	 * The space the user is looking at now. It says nothing about running work: a background
	 * task should use `projects.resolve(sessionCwd)` and read `spaceId`.
	 */
	getSelected(): PluginSpace;
	/** Fired when spaces are added, removed, renamed or reordered. */
	onDidChange(listener: () => void): Disposable;
	/** Fired when the user switches to another space. */
	onDidSelect(listener: (space: PluginSpace) => void): Disposable;
}
