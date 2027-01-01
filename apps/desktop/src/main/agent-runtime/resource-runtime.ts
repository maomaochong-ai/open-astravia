import { homedir } from "node:os";
import { join } from "node:path";
import type {
	CodingAgentPromptRuntimeSourceContext,
	CodingAgentPromptRuntimeSources,
} from "@astravia/coding-agent/composition";
import { getAgentDir, getAstraviaHomePath, getUserSkillsDir } from "@astravia/coding-agent/config";
import {
	configureThemeRuntime,
	detectColorMode,
	detectTerminalBackground,
	loadThemeFromContent,
} from "@astravia/coding-agent/extensions";
import { createCodingAgentNodeExtensionFactoryLoader } from "@astravia/coding-agent/host-services";
import {
	createResourcePackageRuntime,
	createSessionResourceRuntime,
	type ResourceSettingsPort,
	type SessionResourceRuntime,
	type SessionResourceRuntimeOptions,
} from "@astravia/coding-agent/resources";
import { createSettingsRuntimeFromStorage, type SettingsRuntime } from "@astravia/coding-agent/settings";
import { createProjectResourceAccess, resolveProjectSettingsPath } from "@astravia/runtime-desktop";
import {
	createNodeCommandExecutor,
	createNodeResourcePackageHost,
	NodeScopedTextStorage,
	nodeTextFileWatchPort,
} from "@astravia/runtime-node/host";
import { isSshProjectUri, parseProjectLocation } from "@astravia/ssh-transport";
import { getSshConnection } from "../ssh/ssh-runtime.js";

interface DesktopResourceRuntimeScope {
	readonly cwd: string;
	readonly agentDir: string;
	readonly settings: ResourceSettingsPort;
}

interface CreateDesktopSessionResourceRuntimeOptions
	extends Omit<
			SessionResourceRuntimeOptions,
			| "cwd"
			| "agentDir"
			| "settings"
			| "packages"
			| "resourceAccess"
			| "themeParser"
			| "extensionFactoryLoader"
			| "extensionCommandExecutor"
			| "skillLocations"
		>,
		DesktopResourceRuntimeScope {}

export function createDesktopSettingsRuntime(cwd: string | undefined, agentDir: string): SettingsRuntime {
	const global = join(agentDir, "settings.json");
	const defaults = {
		clearOnShrink: process.env.PI_CLEAR_ON_SHRINK === "1",
		showHardwareCursor: process.env.PI_HARDWARE_CURSOR === "1",
	};
	if (cwd === undefined) {
		const storage = new NodeScopedTextStorage({ global });
		return createSettingsRuntimeFromStorage(
			{
				read(scope) {
					return scope === "global" ? storage.read(scope) : undefined;
				},
				withLock(scope, operation) {
					if (scope === "global") storage.withLock(scope, operation);
				},
			},
			defaults,
		);
	}
	return createSettingsRuntimeFromStorage(
		new NodeScopedTextStorage({ global, project: resolveProjectSettingsPath(cwd, agentDir) }),
		defaults,
	);
}

export function createDesktopSessionResourceRuntime(
	options: CreateDesktopSessionResourceRuntimeOptions,
): SessionResourceRuntime {
	configureThemeRuntime({
		colorMode: detectColorMode(process.env),
		defaultThemeName: detectTerminalBackground(process.env),
		watcher: nodeTextFileWatchPort,
	});
	const nodeHost = createNodeResourcePackageHost();
	// 同一个端口同时服务本地与远程项目：`ssh://` 路径读远端，其余读本机。远程项目的 cwd
	// 是 URI，由它派生的每条路径（向上找 AGENTS.md、拼项目技能目录）因此都落到远端；
	// 交给纯本机端口的话，URI 会被解析到本机进程 cwd 之下，再沿本机祖先目录向上读。
	const host = { ...nodeHost, resourceAccess: createProjectResourceAccess(nodeHost.resourceAccess, getSshConnection) };
	const packages = createResourcePackageRuntime({
		cwd: options.cwd,
		agentDir: options.agentDir,
		settings: options.settings,
		...host,
		managedSkillsDir: getUserSkillsDir(),
	});
	const runtime = createSessionResourceRuntime({
		...options,
		packages,
		resourceAccess: host.resourceAccess,
		themeParser: loadThemeFromContent,
		extensionFactoryLoader: createCodingAgentNodeExtensionFactoryLoader(),
		extensionCommandExecutor: createNodeCommandExecutor(),
		skillLocations: {
			managedSkillsDir: getUserSkillsDir(),
			manifestPath: host.resourceAccess.paths.join(getAstraviaHomePath(), "skills-manifest.json"),
		},
	});
	return isSshProjectUri(options.cwd) ? presentRemotePathsAsSeenByTools(runtime) : runtime;
}

/**
 * 远程项目的资源在发现阶段带着 `ssh://<hostId>/…` 形态的路径——那是宿主用来决定「去哪台
 * 机器读」的内部表示。交给模型之前必须换成远端上的绝对路径：模型拿路径去喂 read 和 bash，
 * 而这两个工具就跑在那台机器上。原样给 URI 的话，`bash "$SKILL_DIR/scripts/run.sh"` 会
 * 去执行一个名叫 `ssh:` 的目录下的脚本。
 *
 * 只改对外读出的视图，运行时内部仍用 URI 作为资源身份。
 */
function presentRemotePathsAsSeenByTools(runtime: SessionResourceRuntime): SessionResourceRuntime {
	return new Proxy(runtime, {
		get(target, property, receiver) {
			if (property === "getSkills") {
				return () => {
					const result = target.getSkills();
					return {
						...result,
						skills: result.skills.map((skill) => ({
							...skill,
							filePath: toToolFacingPath(skill.filePath),
							baseDir: toToolFacingPath(skill.baseDir),
						})),
					};
				};
			}
			if (property === "getAgentsFiles") {
				return () => ({
					agentsFiles: target.getAgentsFiles().agentsFiles.map((file) => ({
						...file,
						path: toToolFacingPath(file.path),
					})),
				});
			}
			const value: unknown = Reflect.get(target, property, receiver);
			return typeof value === "function" ? value.bind(target) : value;
		},
	});
}

function toToolFacingPath(path: string): string {
	if (!isSshProjectUri(path)) return path;
	const location = parseProjectLocation(path);
	return location.kind === "ssh" ? location.remotePath : path;
}

/**
 * 远程 SSH 项目打开会话时初始资源扫描的阻塞预算。
 * 超出预算后不再无限卡住 `prompt-runtime`，而是返回已加载资源并交由 `deferredResourceRefresh` 后台补齐。
 */
export const REMOTE_PROMPT_RELOAD_TIMEOUT_MS = 15_000;

export async function createDesktopPromptRuntimeSources(
	context: CodingAgentPromptRuntimeSourceContext,
	options?: { readonly remoteReloadTimeoutMs?: number },
): Promise<CodingAgentPromptRuntimeSources> {
	const agentDir = context.agentDir ?? getAgentDir();
	const settingsSource = createDesktopSettingsRuntime(context.cwd, agentDir);
	const resourceSource = createDesktopSessionResourceRuntime({
		cwd: context.cwd,
		agentDir,
		settings: settingsSource,
		includeAgentSkills: context.sessionOptions.includeAgentSkills,
		runtimeSkillPaths: [...context.runtimeSkillPaths],
		noExtensions: true,
		noPromptTemplates: true,
		noThemes: true,
	});
	const remote = isSshProjectUri(context.cwd);
	if (!remote) {
		await resourceSource.reload();
		return { resourceSource, settingsSource };
	}
	const timeoutMs = options?.remoteReloadTimeoutMs ?? REMOTE_PROMPT_RELOAD_TIMEOUT_MS;
	const controller = new AbortController();
	let timedOut = false;
	const timer = setTimeout(() => {
		timedOut = true;
		controller.abort(new Error(`Remote prompt resource reload timed out after ${timeoutMs}ms`));
	}, timeoutMs);
	timer.unref?.();
	try {
		await Promise.race([
			resourceSource.reload(controller.signal),
			new Promise<never>((_resolve, reject) => {
				controller.signal.addEventListener("abort", () => reject(controller.signal.reason), { once: true });
			}),
		]);
	} catch (error) {
		if (timedOut || controller.signal.aborted) {
			console.warn(
				`[prompt-runtime] remote resource reload timed out after ${timeoutMs}ms for ${context.cwd}; deferring refresh to background`,
			);
		} else {
			console.warn(
				`[prompt-runtime] remote resource reload failed for ${context.cwd}; deferring refresh to background`,
				error,
			);
		}
	} finally {
		clearTimeout(timer);
	}
	return {
		resourceSource,
		settingsSource,
		deferredResourceRefresh: true,
	};
}

export function createDesktopSkillResourceRuntime(options: {
	readonly cwd?: string;
	readonly includeAgentSkills: boolean;
	readonly additionalSkillPaths: string[];
}): SessionResourceRuntime {
	const cwd = options.cwd ?? homedir();
	const agentDir = getAgentDir();
	return createDesktopSessionResourceRuntime({
		cwd,
		scope: options.cwd === undefined ? "global" : "workspace",
		agentDir,
		settings: createDesktopSettingsRuntime(options.cwd, agentDir),
		includeAgentSkills: options.includeAgentSkills,
		additionalSkillPaths: options.additionalSkillPaths,
		noExtensions: true,
		noPromptTemplates: true,
		noThemes: true,
	});
}
