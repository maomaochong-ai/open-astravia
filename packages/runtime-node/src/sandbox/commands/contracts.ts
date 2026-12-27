export type NodeSandboxPlatform = "win32" | "linux" | "darwin";

export type NodeSandboxEnvironment = Readonly<Record<string, string | undefined>>;

export interface NodeSandboxShell {
	readonly executable: string;
	readonly args: readonly string[];
}

/** The command a sandbox is about to run, as the shell will receive it. */
export interface NodeSandboxCommand {
	readonly command: string;
	readonly cwd: string;
}

/**
 * How one session's sandbox differs from the default, which lets commands write the working
 * directory and temp directories and read everything outside the sensitive list.
 */
export interface NodeSandboxScope {
	/**
	 * When set, commands may write only inside these absolute paths (and temp directories), not the
	 * working directory. Read before each command with the command about to run, so a change applies
	 * from the next one.
	 */
	readonly writableRoots?: (command: NodeSandboxCommand) => readonly string[];
	/**
	 * Absolute paths (or `~/…`) commands may read but never write, even on the sensitive list. Those
	 * under the user's home also show at the same place under the sandbox's temporary home, so
	 * programs that look in `$HOME` find them.
	 */
	readonly readOnlyPaths?: readonly string[];
}
