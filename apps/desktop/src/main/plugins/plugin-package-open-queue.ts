import { fileURLToPath } from "node:url";
import { isAstraviaPluginPackagePath } from "./plugin-package-extension.js";

/** Linux desktop entries pass `%U`, so an associated file can arrive as a file URL. */
function toFilePath(value: string): string {
	if (!value.toLowerCase().startsWith("file://")) return value;
	try {
		return fileURLToPath(value);
	} catch {
		return value;
	}
}

/**
 * Package files the OS asked Astravia to open, waiting for the renderer to authorize them.
 *
 * The renderer pulls the paths; `connect` only tells it that something is waiting. A request that
 * arrives before the window exists, or while the renderer is suspended or reloading, therefore stays
 * here until the next mount takes it.
 */
export class PluginPackageOpenQueue {
	private readonly pending: string[] = [];
	private notify: (() => void) | undefined;

	/** Returns false when the path is not a plugin package, so the caller can leave the event alone. */
	enqueue(value: string): boolean {
		const filePath = toFilePath(value);
		if (!isAstraviaPluginPackagePath(filePath)) return false;
		if (!this.pending.includes(filePath)) this.pending.push(filePath);
		this.notify?.();
		return true;
	}

	enqueueFromArgv(argv: readonly string[]): void {
		for (const value of argv) this.enqueue(value);
	}

	/** Called once Desktop can show a window; requests queued during startup are announced right away. */
	connect(notify: () => void): void {
		this.notify = notify;
		if (this.pending.length > 0) notify();
	}

	take(): string[] {
		return this.pending.splice(0);
	}
}

export const pluginPackageOpenQueue = new PluginPackageOpenQueue();
