import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
	PluginContext,
	PluginFileExplorerChange,
	PluginFileExplorerDecorationProvider,
	PluginFileExplorerEntry,
} from "@astravia-org/plugin-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { awaitCommandsIdle, gitAsync, gitOk, runAsync } from "./git-run";
import plugin from "../src/index";

let root: string;

const git = (...args: string[]): Promise<string> => gitOk(args, { cwd: root });

function entry(path: string): PluginFileExplorerEntry {
	return { name: path.slice(path.lastIndexOf("/") + 1), path, isDirectory: false, size: 0, modifiedAt: 0 };
}

/** 只实现激活过程真正会碰到的宿主面；其余留空，免得靠「猜」跑通。 */
function createHostContext(workspaceRoot: string): {
	ctx: PluginContext;
	decorations: PluginFileExplorerDecorationProvider[];
	notifyFilesChanged: (changes: readonly PluginFileExplorerChange[]) => void;
} {
	const decorations: PluginFileExplorerDecorationProvider[] = [];
	const fileListeners: Array<(changes: readonly PluginFileExplorerChange[]) => void> = [];
	const disposable = { dispose: () => {} };
	const ctx = {
		permissions: { has: () => true, require: () => {} },
		command: {
			run: async (command: string, args: string[], options?: { cwd?: string }) => {
				return runAsync(command, args, { cwd: options?.cwd ?? workspaceRoot });
			},
		},
		fs: { stat: async () => null, readFile: async () => ({ content: "", encoding: "utf8" }) },
		official: { sessions: { onRunningChanged: () => disposable } },
		storage: { get: async () => null, set: async () => {}, delete: async () => {} },
		ai: {},
		ui: {
			registerActivityTab: () => disposable,
			registerHeaderAction: () => disposable,
			registerWorkspaceView: () => disposable,
			registerTurnCard: () => disposable,
			setActivityTabVisible: () => {},
			openActivityTab: () => {},
			setActivityPanelWidth: () => {},
			notify: () => {},
		},
		conversation: { on: () => disposable },
		agent: { registerHook: () => disposable },
		fileExplorer: {
			getWorkspaceRoots: () => [{ name: "repo", path: workspaceRoot }],
			onDidChangeFiles: (listener: (changes: readonly PluginFileExplorerChange[]) => void) => {
				fileListeners.push(listener);
				return disposable;
			},
			registerDecorationProvider: (provider: PluginFileExplorerDecorationProvider) => {
				decorations.push(provider);
				return disposable;
			},
		},
	} as unknown as PluginContext;
	return {
		ctx,
		decorations,
		notifyFilesChanged: (changes) => {
			for (const listener of fileListeners) listener(changes);
		},
	};
}

beforeEach(async () => {
	root = mkdtempSync(join(tmpdir(), "astravia-badge-activate-"));
	await git("init", "-b", "main");
	await git("config", "user.name", "Fixture");
	await git("config", "user.email", "fixture@example.com");
	await git("config", "core.hooksPath", join(root, "no-hooks"));
	await git("config", "commit.gpgsign", "false");
	await git("config", "core.autocrlf", "false");
	writeFileSync(join(root, "tracked.ts"), "export const a = 1;\n");
	await git("add", "tracked.ts");
	await git("commit", "-m", "init");
});

afterEach(async () => {
	plugin.deactivate?.();
	rmSync(root, { recursive: true, force: true, maxRetries: 60, retryDelay: 100 });
});

describe("git plugin activation", () => {
	it("marks edited and new files after the workspace changes", async () => {
		const { ctx, decorations, notifyFilesChanged } = createHostContext(root);
		plugin.activate?.(ctx);
		expect(decorations.map((provider) => provider.id)).toEqual(["status-badges"]);

		const provider = decorations[0]!;
		const badge = (name: string) => provider.provideDecoration(entry(join(root, name)))?.badge ?? null;

		// 激活时工作区是干净的。
		await vi.waitFor(() => expect(badge("tracked.ts")).toBeNull(), { timeout: 5000 });

		// 用户改了已跟踪文件、又新建一个；宿主发来文件事件，徽标应当随之更新。
		writeFileSync(join(root, "tracked.ts"), "export const a = 2;\n");
		writeFileSync(join(root, "untracked.md"), "# note\n");
		notifyFilesChanged([{ type: "changed", path: join(root, "tracked.ts") }]);

		await vi.waitFor(() => expect(badge("tracked.ts")).toBe("M"), { timeout: 8000 });
		expect(badge("untracked.md")).toBe("U");
		// 没改过的文件不挂标记。
		expect(badge("missing.md")).toBeNull();
	});
});
