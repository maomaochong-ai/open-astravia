import { spawn } from "node:child_process";
import { getPriority, constants as osConstants, setPriority } from "node:os";

/**
 * Lower an agent-spawned child process to below-normal scheduling priority so
 * concurrent builds/tests across sessions do not starve the interactive host UI.
 * Descendants inherit the priority on POSIX and Windows; failures (exited pid,
 * restricted sandbox/container permissions) are ignored safely.
 */
export function lowerChildProcessPriority(pid: number | undefined): void {
	if (pid === undefined || pid <= 0) return;
	try {
		const target = osConstants.priority.PRIORITY_BELOW_NORMAL;
		if (process.platform !== "win32" && getPriority(0) >= target) return;
		setPriority(pid, target);
	} catch {
		// Process may have already exited or the environment may disallow priority changes.
	}
}

export function killNodeProcessTree(pid: number): void {
	if (process.platform === "win32") {
		try {
			spawn("taskkill", ["/F", "/T", "/PID", String(pid)], {
				stdio: "ignore",
				detached: true,
				windowsHide: true,
			});
		} catch {
			// The process may already have exited or taskkill may be unavailable.
		}
		return;
	}

	try {
		process.kill(-pid, "SIGKILL");
	} catch {
		try {
			process.kill(pid, "SIGKILL");
		} catch {
			// The process may already have exited.
		}
	}
}
