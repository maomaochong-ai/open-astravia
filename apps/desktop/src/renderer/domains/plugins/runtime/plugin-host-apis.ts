import type {
	Disposable,
	OcrClient,
	PluginArtifactsApi,
	PluginBrowserApi,
	PluginCaptureApi,
	PluginCommandApi,
	PluginCommandSpawnExit,
	PluginCommandSpawnHandle,
	PluginConversationApi,
	PluginDesktopControlApi,
	PluginDownloadsApi,
	PluginFsApi,
	PluginGatewayApi,
	PluginI18nApi,
	PluginJob,
	PluginJobsApi,
	PluginMediaApi,
	PluginSecretsApi,
	PluginShellApi,
	PluginSpeechApi,
} from "@astravia-org/plugin-sdk";
import { resolveCatalogKey, resolvePluginText } from "@astravia-org/plugin-sdk";
import type { InstalledPlugin } from "@preload/api";
import { i18n } from "@shared/i18n";
import { subscribeDirChanged } from "@shared/lib/dir-change-events";
import { activeSessionAtom, languageAtom, newSessionContextCwdAtom, openUrlInBrowserAtom } from "@shared/store/atoms";
import { projectsAtom } from "@shared/store/project-atoms";
import { showToast } from "@shared/store/toast-atoms";
import { getDefaultStore } from "jotai";
import { router } from "../../../router";
import { prepareSubagentRecord } from "../../conversation/services/open-subagent-record";
import { normalizeBrowserOpenUrl } from "./browser-open-policy";
import { createBuiltinBrowserAutomation } from "./builtin-browser-bridge";
import { trackActivationDisposable } from "./plugin-activation-disposables";
import {
	pluginHostBridge,
	registerPluginMediaProviderHandler,
	registerPluginOcrProviderHandler,
} from "./plugin-host-bridge";
import { createPluginPermissionApi as createPermissionApi } from "./plugin-permissions";
import { logPluginRuntimeError } from "./plugin-runtime-log";
import { subscribePluginSecretsChanged } from "./plugin-secrets-subscription";
import { createPluginStorageApi } from "./plugin-storage-api";

/** 读生成指标只需要 `agent.session.metrics`；能读整个会话（`agent.session.read`）的插件自然也能读指标。 */
function requireGenerationMetricsPermission(permissions: ReturnType<typeof createPermissionApi>): void {
	if (permissions.has("agent.session.read")) return;
	permissions.require("agent.session.metrics");
}

export function createConversationApi(plugin: InstalledPlugin, disposers: Array<() => void>): PluginConversationApi {
	const permissions = createPermissionApi(plugin);
	return {
		sendPrompt: async (text) => {
			permissions.require("agent.session.write");
			return pluginHostBridge.conversation.sendPrompt(text);
		},
		createSession: async (cwd, options) => {
			// 与 sendPrompt 同权限：都是「让 agent 开始干活」，不另开权限位。
			permissions.require("agent.session.write");
			return pluginHostBridge.conversation.createSession(cwd, options);
		},
		insertText: (text) => {
			permissions.require("agent.session.write");
			pluginHostBridge.conversation.insertText(text);
		},
		getWorkspaceCwd: () => {
			permissions.require("agent.session.write");
			const store = getDefaultStore();
			const active = store.get(activeSessionAtom);
			if (active?.cwd) return active.cwd;
			// 先看当前路由：新会话页/项目页所选项目优先于默认对话项目。
			try {
				const hash = window.location.hash.replace(/^#/, "");
				const queryStart = hash.indexOf("?");
				const pathname = queryStart >= 0 ? hash.slice(0, queryStart) : hash;
				if (pathname.startsWith("/new-session")) {
					const contextCwd = store.get(newSessionContextCwdAtom);
					if (contextCwd) return contextCwd;
				}
				if (queryStart >= 0) {
					const raw = new URLSearchParams(hash.slice(queryStart + 1)).get("cwd");
					if (raw) {
						let value = raw;
						for (let i = 0; i < 3; i += 1) {
							try {
								const decoded = decodeURIComponent(value);
								if (decoded === value) break;
								value = decoded;
							} catch {
								break;
							}
						}
						return value;
					}
				}
				if (pathname.startsWith("/project/")) {
					return decodeURIComponent(pathname.slice("/project/".length));
				}
			} catch {
				// 忽略路由解析失败，继续回退默认项目。
			}
			const projects = store.get(projectsAtom) ?? [];
			const preferred = projects.find((project) => project.isDefault) ?? projects[0];
			return preferred?.cwd ?? null;
		},
		openSessionRecord: (path, title) => {
			permissions.require("agent.session.read");
			prepareSubagentRecord(path);
			void router.navigate({
				to: "/viewer/$path",
				params: { path: encodeURIComponent(path) },
				search: { origin: "subagent", ...(title ? { title } : {}) },
			});
		},
		abort: async () => {
			permissions.require("agent.session.write");
			await pluginHostBridge.conversation.abort();
		},
		getMessages: (options) => {
			permissions.require("agent.session.read");
			return pluginHostBridge.conversation.getMessages(options);
		},
		getGenerationMetrics: () => {
			requireGenerationMetricsPermission(permissions);
			return pluginHostBridge.conversation.getGenerationMetrics();
		},
		onGenerationMetrics: (listener) => {
			requireGenerationMetricsPermission(permissions);
			return trackActivationDisposable(
				pluginHostBridge.conversation.onGenerationMetrics((snapshot) => {
					try {
						listener(snapshot);
					} catch (error) {
						logPluginRuntimeError(
							"generation metrics listener failed",
							{
								pluginId: plugin.id,
								pluginVersion: plugin.activeVersion,
								stage: "conversation-event",
								eventType: "generation-metrics",
							},
							error,
						);
					}
				}),
				disposers,
			);
		},
		on: (listener) => {
			permissions.require("agent.session.read");
			return trackActivationDisposable(
				pluginHostBridge.conversation.on((event) => {
					try {
						listener(event);
					} catch (error) {
						logPluginRuntimeError(
							"conversation listener failed",
							{
								pluginId: plugin.id,
								pluginVersion: plugin.activeVersion,
								stage: "conversation-event",
								eventType: event.type,
							},
							error,
						);
					}
				}),
				disposers,
			);
		},
	};
}

export function createFsApi(
	plugin: InstalledPlugin,
	capabilitySessionId: string,
	disposers: Array<() => void>,
): PluginFsApi {
	const permissions = createPermissionApi(plugin);
	const filesystem = window.astravia.plugins.internalCapabilities.filesystem;
	return {
		readDir: (dirPath) => {
			permissions.require("fs.read");
			return filesystem.readDirectory(capabilitySessionId, dirPath);
		},
		readFile: (filePath) => {
			permissions.require("fs.read");
			return filesystem.readFile(capabilitySessionId, filePath);
		},
		readBinaryFile: (filePath) => {
			permissions.require("fs.read");
			return filesystem.readBinaryFile(capabilitySessionId, filePath);
		},
		getPreviewUrl: (filePath, options) => {
			permissions.require("fs.read");
			return filesystem.getPreviewUrl(capabilitySessionId, filePath, options);
		},
		writeFile: (filePath, content, encoding) => {
			permissions.require("fs.write");
			return filesystem.writeFile(capabilitySessionId, filePath, content, encoding);
		},
		stat: (filePath) => {
			permissions.require("fs.read");
			return filesystem.stat(capabilitySessionId, filePath);
		},
		rename: (oldPath, newPath) => {
			permissions.require("fs.write");
			return filesystem.rename(capabilitySessionId, oldPath, newPath);
		},
		delete: (targetPath) => {
			permissions.require("fs.write");
			return filesystem.delete(capabilitySessionId, targetPath);
		},
		move: (sourcePath, destDir) => {
			permissions.require("fs.write");
			return filesystem.move(capabilitySessionId, sourcePath, destDir);
		},
		createDirectory: (dirPath) => {
			permissions.require("fs.write");
			return filesystem.createDirectory(capabilitySessionId, dirPath);
		},
		listFilesRecursive: (rootPath, options) => {
			permissions.require("fs.read");
			return filesystem.listFilesRecursive(capabilitySessionId, rootPath, options);
		},
		saveAs: (defaultFileName, content, encoding, options) => {
			permissions.require("fs.write");
			return window.astravia.dialog.saveData(defaultFileName, content, encoding, options);
		},
		pickDirectory: async (options) => {
			permissions.require("fs.read");
			if (options?.access === "write") permissions.require("fs.write");
			return window.astravia.pluginHost.pickDirectory(capabilitySessionId, options);
		},
		pickFile: async (options) => {
			permissions.require("fs.read");
			if (options?.access === "write") permissions.require("fs.write");
			return window.astravia.pluginHost.pickFile(capabilitySessionId, options);
		},
		listGrants: async () => {
			permissions.require("fs.read");
			return window.astravia.pluginHost.listFileGrants(capabilitySessionId);
		},
		releaseGrant: async (grantId) => {
			permissions.require("fs.read");
			await window.astravia.pluginHost.releaseFileGrant(capabilitySessionId, grantId);
		},
		onDidChangeGrants: (listener) => {
			permissions.require("fs.read");
			const dispose = window.astravia.pluginHost.onFileGrantsChanged((event) => {
				if (event.pluginId === plugin.id) listener();
			});
			disposers.push(dispose);
			return { dispose };
		},
		watchDirectory: (dirPath, listener) => {
			permissions.require("fs.read");
			const unsubscribe = subscribeDirChanged(listener);
			void window.astravia.fs.watchDir(dirPath).catch((error: unknown) => {
				unsubscribe();
				logPluginRuntimeError(
					"directory watch failed",
					{
						pluginId: plugin.id,
						pluginVersion: plugin.activeVersion,
						capabilitySessionId,
						stage: "watch-directory",
						directory: dirPath,
					},
					error,
				);
			});
			return {
				dispose: () => {
					unsubscribe();
					void window.astravia.fs.unwatchDir(dirPath);
				},
			};
		},
	};
}

export function createPluginSecretsApi(
	plugin: InstalledPlugin,
	capabilitySessionId: string,
	disposers: Array<() => void>,
): PluginSecretsApi {
	const permissions = createPermissionApi(plugin);
	const listeners = new Set<(keys: readonly string[]) => void>();
	const unsub = subscribePluginSecretsChanged(window.astravia.plugins, plugin.id, (keys) => {
		for (const listener of listeners) listener(keys);
	});
	disposers.push(() => {
		unsub();
		listeners.clear();
	});
	return {
		get(key: string): Promise<string | undefined> {
			permissions.require("secrets.read");
			return window.astravia.plugins.secretsGet(capabilitySessionId, key);
		},
		has(key: string): Promise<boolean> {
			permissions.require("secrets.read");
			return window.astravia.plugins.secretsHas(capabilitySessionId, key);
		},
		keys(): Promise<string[]> {
			permissions.require("secrets.read");
			return window.astravia.plugins.secretsKeys(capabilitySessionId);
		},
		set(key: string, value: string): Promise<void> {
			permissions.require("secrets.write");
			return window.astravia.plugins.secretsSet(capabilitySessionId, key, value);
		},
		delete(key: string): Promise<void> {
			permissions.require("secrets.write");
			return window.astravia.plugins.secretsDelete(capabilitySessionId, key);
		},
		onChange(listener: (keys: readonly string[]) => void): Disposable {
			listeners.add(listener);
			return { dispose: () => listeners.delete(listener) };
		},
	};
}

export function createBrowserApi(plugin: InstalledPlugin, capabilitySessionId: string): PluginBrowserApi {
	const permissions = createPermissionApi(plugin);
	const browser = window.astravia.plugins.internalCapabilities.browser;
	const builtinAutomation = createBuiltinBrowserAutomation(plugin.allowedBrowserHosts);
	return {
		open: (url) => {
			permissions.require("browser.open");
			const normalizedUrl = normalizeBrowserOpenUrl(url, plugin.allowedBrowserHosts);
			const store = getDefaultStore();
			if (!store.get(activeSessionAtom)) throw new Error("Cannot open browser without an active session");
			store.set(openUrlInBrowserAtom, normalizedUrl);
		},
		builtin: {
			open: (url) => {
				permissions.require("browser.open");
				return builtinAutomation.open(url);
			},
			snapshot: (options) => {
				permissions.require("browser.read");
				return builtinAutomation.snapshot(options);
			},
			act: (action, options) => {
				permissions.require("browser.interact");
				return builtinAutomation.act(action, options);
			},
		},
		runtime: {
			status: () => {
				permissions.require("browser.read");
				return browser.runtimeStatus(capabilitySessionId);
			},
			install: (step) => {
				permissions.require("browser.runtime.manage");
				return browser.runtimeInstall(capabilitySessionId, step);
			},
		},
		sessions: {
			create: (options) => {
				permissions.require("browser.read");
				if (options?.profile?.type === "persistent") permissions.require("browser.profile.persist");
				if (options?.source === "attach") permissions.require("browser.attach");
				return browser.createSession(capabilitySessionId, options);
			},
			get: (sessionId) => {
				permissions.require("browser.read");
				return browser.getSession(capabilitySessionId, sessionId);
			},
			close: (sessionId) => {
				permissions.require("browser.read");
				return browser.closeSession(capabilitySessionId, sessionId);
			},
		},
		navigate: (sessionId, url) => {
			permissions.require("browser.read");
			return browser.navigate(capabilitySessionId, sessionId, url);
		},
		snapshot: (sessionId, options) => {
			permissions.require("browser.read");
			return browser.snapshot(capabilitySessionId, sessionId, options);
		},
		readText: (sessionId, options) => {
			permissions.require("browser.read");
			return browser.readText(capabilitySessionId, sessionId, options);
		},
		screenshot: (sessionId, options) => {
			permissions.require("browser.read");
			return browser.screenshot(capabilitySessionId, sessionId, options);
		},
		act: (sessionId, action, options) => {
			permissions.require("browser.interact");
			return browser.act(capabilitySessionId, sessionId, action, options);
		},
	};
}

export function createDesktopControlApi(plugin: InstalledPlugin, capabilitySessionId: string): PluginDesktopControlApi {
	const permissions = createPermissionApi(plugin);
	const desktopControl = window.astravia.plugins.internalCapabilities.desktopControl;
	return {
		elementSnapshot: (input) => {
			permissions.require(input.target === "frontmost" ? "desktop-control.frontmost" : "desktop-control.observe");
			return desktopControl.elementSnapshot(capabilitySessionId, input);
		},
		screenSnapshot: (input) => {
			permissions.require(input.target === "frontmost" ? "desktop-control.frontmost" : "desktop-control.observe");
			return desktopControl.screenSnapshot(capabilitySessionId, input);
		},
		act: (input) => {
			permissions.require(input.target === "frontmost" ? "desktop-control.frontmost" : "desktop-control.interact");
			return desktopControl.act(capabilitySessionId, input);
		},
		launchApp: (input) => {
			permissions.require("desktop-control.frontmost");
			return desktopControl.launchApp(capabilitySessionId, input);
		},
		closeApp: (input) => {
			permissions.require("desktop-control.frontmost");
			return desktopControl.closeApp(capabilitySessionId, input);
		},
		overlay: (input) => {
			permissions.require(input.target === "frontmost" ? "desktop-control.frontmost" : "desktop-control.observe");
			return desktopControl.overlay(capabilitySessionId, input);
		},
		permissionStatus: () => {
			permissions.require("desktop-control.observe");
			return desktopControl.permissionStatus(capabilitySessionId);
		},
		permissionRequest: (input) => {
			permissions.require("desktop-control.frontmost");
			return desktopControl.permissionRequest(capabilitySessionId, input);
		},
	};
}

export function createSpeechApi(plugin: InstalledPlugin, disposers: Array<() => void>): PluginSpeechApi {
	const permissions = createPermissionApi(plugin);
	return {
		getStatus: () => {
			permissions.require("speech.input");
			return window.astravia.speechInput.getStatus();
		},
		start: () => {
			permissions.require("speech.input");
			return window.astravia.speechInput.start();
		},
		pushAudio: (sessionId, samples) => {
			permissions.require("speech.input");
			window.astravia.speechInput.pushAudio(sessionId, samples);
		},
		stop: (sessionId) => {
			permissions.require("speech.input");
			return window.astravia.speechInput.stop(sessionId);
		},
		cancel: (sessionId) => {
			permissions.require("speech.input");
			return window.astravia.speechInput.cancel(sessionId);
		},
		speak: (text) => {
			permissions.require("speech.input");
			if (typeof window.astravia.speechInput.speak !== "function") {
				return Promise.reject(new Error("Speech output is unavailable in this host"));
			}
			return window.astravia.speechInput.speak(text);
		},
		cancelSpeak: () => {
			permissions.require("speech.input");
			if (typeof window.astravia.speechInput.cancelSpeak !== "function") return Promise.resolve();
			return window.astravia.speechInput.cancelSpeak();
		},
		onEvent: (listener) => {
			permissions.require("speech.input");
			const unsubscribe = window.astravia.speechInput.onEvent(listener);
			return trackActivationDisposable({ dispose: unsubscribe }, disposers);
		},
	};
}

export function createDownloadsApi(plugin: InstalledPlugin, disposers: Array<() => void>): PluginDownloadsApi {
	const permissions = createPermissionApi(plugin);
	return {
		start: (params) => {
			permissions.require("downloads.manage");
			return window.astravia.downloads.start(params);
		},
		pause: (id) => {
			permissions.require("downloads.manage");
			return window.astravia.downloads.pause(id);
		},
		resume: (id) => {
			permissions.require("downloads.manage");
			return window.astravia.downloads.resume(id);
		},
		cancel: (id) => {
			permissions.require("downloads.manage");
			return window.astravia.downloads.cancel(id);
		},
		remove: (id, deleteFile) => {
			permissions.require("downloads.manage");
			return window.astravia.downloads.remove(id, deleteFile);
		},
		list: () => {
			permissions.require("downloads.manage");
			return window.astravia.downloads.list();
		},
		openFile: (id) => {
			permissions.require("downloads.manage");
			return window.astravia.downloads.openFile(id);
		},
		showInFolder: (id) => {
			permissions.require("downloads.manage");
			return window.astravia.downloads.showInFolder(id);
		},
		getDefaultDir: () => {
			permissions.require("downloads.manage");
			return window.astravia.downloads.getDefaultDir();
		},
		resolveModelSources: (request) => {
			permissions.require("downloads.manage");
			return window.astravia.downloads.resolveModelSources(request);
		},
		onEvent: (listener) => {
			permissions.require("downloads.manage");
			const unsubscribe = window.astravia.downloads.onEvent(listener);
			return trackActivationDisposable({ dispose: unsubscribe }, disposers);
		},
	};
}

export function createMediaApi(
	plugin: InstalledPlugin,
	capabilitySessionId: string,
	activationId: string,
	disposers: Array<() => void>,
	pendingRuntimeRegistrations: Promise<void>[],
): PluginMediaApi {
	const permissions = createPermissionApi(plugin);
	const media = window.astravia.plugins.internalCapabilities.media;
	return {
		registerProvider: (registration) => {
			permissions.require("media.provider.register");
			if (typeof registration.id !== "string" || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(registration.id)) {
				throw new Error("Media provider id must be 1-64 lowercase characters, numbers, dot, underscore, or dash");
			}
			if (!Array.isArray(registration.capabilities) || registration.capabilities.length === 0) {
				throw new Error("Media provider capabilities are required");
			}
			if (typeof registration.submit !== "function") throw new Error("Media provider submit handler is required");
			const handlerId = `${registration.id}:${crypto.randomUUID()}`;
			const handlerHandle = registerPluginMediaProviderHandler({
				pluginId: plugin.id,
				handlerId,
				registration,
			});
			const registrationPromise = window.astravia.plugins
				.registerMediaProvider(plugin.id, {
					id: registration.id,
					displayName: registration.displayName?.trim() || undefined,
					capabilities: registration.capabilities,
					handlerId,
					activationId,
					hasGetJob: typeof registration.getJob === "function",
					hasCancelJob: typeof registration.cancelJob === "function",
				})
				.catch((error: Error) => {
					handlerHandle.dispose();
					throw error;
				});
			pendingRuntimeRegistrations.push(registrationPromise);
			let disposed = false;
			const dispose = (): void => {
				if (disposed) return;
				disposed = true;
				handlerHandle.dispose();
				void window.astravia.plugins.unregisterMediaProvider(plugin.id, registration.id, activationId);
			};
			disposers.push(dispose);
			return { dispose };
		},
		listProviders: () => {
			permissions.require("media.generate");
			return media.listProviders(capabilitySessionId);
		},
		onProvidersChanged: (listener) => {
			permissions.require("media.generate");
			const unsubscribe = window.astravia.plugins.onMediaProvidersChanged(listener);
			return { dispose: unsubscribe };
		},
		submit: (request) => {
			permissions.require("media.generate");
			return media.submit(capabilitySessionId, toJsonValue(request) as Parameters<typeof media.submit>[1]);
		},
	};
}

export function createOcrApi(
	plugin: InstalledPlugin,
	capabilitySessionId: string,
	disposers: Array<() => void>,
	activationId: string,
	pendingRuntimeRegistrations: Promise<void>[],
): OcrClient {
	const permissions = createPermissionApi(plugin);
	const ocr = window.astravia.plugins.internalCapabilities.ocr;
	return {
		registerProvider: (registration) => {
			permissions.require("ai.ocr.provider.register");
			if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(registration.id)) throw new Error("Invalid OCR provider id");
			if (typeof registration.recognize !== "function")
				throw new Error("OCR provider recognize handler is required");
			const handlerId = `${registration.id}:${crypto.randomUUID()}`;
			const handler = registerPluginOcrProviderHandler({ pluginId: plugin.id, handlerId, registration });
			const promise = window.astravia.plugins
				.registerOcrProvider(plugin.id, {
					id: registration.id,
					displayName: registration.displayName,
					protocolVersion: registration.protocolVersion,
					processing: registration.processing,
					execution: registration.execution,
					input: registration.input,
					output: registration.output,
					network: registration.network,
					configuration: registration.configuration,
					handlerId,
					activationId,
				})
				.catch((error: Error) => {
					handler.dispose();
					throw error;
				});
			pendingRuntimeRegistrations.push(promise);
			let disposed = false;
			const dispose = (): void => {
				if (disposed) return;
				disposed = true;
				handler.dispose();
				void registration.dispose?.();
				void window.astravia.plugins.unregisterOcrProvider(plugin.id, registration.id, activationId);
			};
			disposers.push(dispose);
			return { dispose };
		},
		listProviders: () => {
			permissions.require("ai.ocr.recognize");
			return ocr.listProviders(capabilitySessionId);
		},
		onProvidersChanged: (listener) => {
			permissions.require("ai.ocr.recognize");
			return trackActivationDisposable(
				{ dispose: window.astravia.plugins.onOcrProvidersChanged(listener) },
				disposers,
			);
		},
		recognize: (request, options) => {
			permissions.require("ai.ocr.recognize");
			if (options?.signal?.aborted) return Promise.reject(abortError(options.signal));
			return ocr.recognize(capabilitySessionId, toJsonValue(request) as Parameters<typeof ocr.recognize>[1]);
		},
	};
}

function abortError(signal: AbortSignal): Error {
	return signal.reason instanceof Error ? signal.reason : new DOMException("The operation was aborted", "AbortError");
}

function waitForPoll(ms: number, signal?: AbortSignal): Promise<void> {
	if (signal?.aborted) return Promise.reject(abortError(signal));
	return new Promise((resolve, reject) => {
		const timeout = window.setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		const onAbort = (): void => {
			window.clearTimeout(timeout);
			reject(signal ? abortError(signal) : new DOMException("The operation was aborted", "AbortError"));
		};
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

export function createJobsApi(plugin: InstalledPlugin, capabilitySessionId: string): PluginJobsApi {
	const permissions = createPermissionApi(plugin);
	const jobs = window.astravia.plugins.internalCapabilities.jobs;
	const idOf = (job: string | { id: string }): string => (typeof job === "string" ? job : job.id);
	return {
		get: (job) => {
			permissions.require("media.generate");
			return jobs.get(capabilitySessionId, idOf(job));
		},
		cancel: (job) => {
			permissions.require("media.generate");
			return jobs.cancel(capabilitySessionId, idOf(job));
		},
		wait: async <TJob extends PluginJob>(
			job: TJob | { id: string } | string,
			options?: Parameters<PluginJobsApi["wait"]>[1],
		) => {
			permissions.require("media.generate");
			const id = idOf(job);
			let current =
				typeof job === "object" && "status" in job ? job : ((await jobs.get(capabilitySessionId, id)) as TJob);
			const terminal = new Set(["succeeded", "failed", "cancelled"]);
			while (!terminal.has(current.status)) {
				await waitForPoll(options?.pollIntervalMs ?? 500, options?.signal);
				current = (await jobs.get(capabilitySessionId, id)) as TJob;
			}
			return current;
		},
	};
}

export function createArtifactsApi(plugin: InstalledPlugin, capabilitySessionId: string): PluginArtifactsApi {
	const permissions = createPermissionApi(plugin);
	const artifacts = window.astravia.plugins.internalCapabilities.artifacts;
	return {
		persist: async (artifact, destination) => {
			permissions.require("media.generate");
			const persisted = await artifacts.persist(capabilitySessionId, {
				artifactId: typeof artifact === "string" ? artifact : artifact.id,
				destination,
			});
			return persisted.type === "storage-blob"
				? { ...persisted, type: "plugin-blob", blobId: persisted.id }
				: { ...persisted, type: "workspace-file" };
		},
		release: (artifact) => {
			permissions.require("media.generate");
			return artifacts.release(capabilitySessionId, typeof artifact === "string" ? artifact : artifact.id);
		},
	};
}

/**
 * 网关调用不挂可声明权限，只按来源收口：`ctx.gateway` 仅对随包分发的 official
 * 插件挂载，第三方插件读到 undefined。主进程的 capability 适配层
 * 会再校验一次 session 的 official 属性，这里只是不把入口暴露出去。
 */
export function createGatewayApi(capabilitySessionId: string): PluginGatewayApi {
	return {
		// 同样按 JSON 归一化：请求体也要过 capability 的 CapabilityJsonValue 校验，
		// body 里带一个 undefined 字段就会让整次调用被拒（见 toJsonValue）。
		request: (request) =>
			window.astravia.plugins.gatewayRequest(capabilitySessionId, toJsonValue(request) as typeof request),
	};
}

/**
 * 按 JSON 语义归一化再过 IPC。
 *
 * capability 的 CapabilityJsonValue 不接受 undefined，而 Electron 的 structured
 * clone 会原样保留值为 undefined 的键——插件写一个带可选字段的普通对象
 * （`{ parent: undefined }`）就会被 capability 层判为非法输入而整体拒绝。
 * Gateway 与媒体 capability 的契约只接受 JSON 值，这里按 JSON.stringify 的语义丢弃 undefined。
 */
function toJsonValue(value: unknown): unknown {
	if (value === undefined) return null;
	return JSON.parse(JSON.stringify(value));
}

export function createStorageApi(plugin: InstalledPlugin, capabilitySessionId: string, disposers: Array<() => void>) {
	const requireRead = (): void => createPermissionApi(plugin).require("storage.read");
	const requireWrite = (): void => createPermissionApi(plugin).require("storage.write");
	return createPluginStorageApi(
		capabilitySessionId,
		{
			...window.astravia.plugins,
			onStorageChanged: (listener) => {
				const dispose = window.astravia.pluginHost.onStorageChanged(({ pluginId, revision, changedPaths }) => {
					if (pluginId === plugin.id) listener({ revision, changedPaths });
				});
				disposers.push(dispose);
				return dispose;
			},
		},
		requireRead,
		requireWrite,
	);
}

export function createI18nApi(plugin: InstalledPlugin): PluginI18nApi {
	const store = getDefaultStore();
	return {
		get locale(): string {
			return store.get(languageAtom);
		},
		t: (key, params) => resolveCatalogKey(key, plugin.locales, store.get(languageAtom), plugin.defaultLocale, params),
		onChange: (listener) => {
			const unsub = store.sub(languageAtom, () => listener(store.get(languageAtom)));
			return { dispose: unsub };
		},
	};
}

/**
 * Resolve a host-rendered plugin string against that plugin's own catalogs.
 * Manifest fields such as `name` carry `%key%` placeholders; literals pass
 * through untouched.
 */
export function resolvePluginDisplayText(plugin: InstalledPlugin, raw: string): string {
	return resolvePluginText(
		raw,
		plugin.locales ?? {},
		getDefaultStore().get(languageAtom),
		plugin.defaultLocale ?? "zh",
	);
}

/** Max characters of a plugin error cause shown inline in a toast. */
const PLUGIN_ERROR_SUMMARY_LIMIT = 240;

/**
 * One-line user-facing cause of a plugin error, or null when there is nothing
 * to show (empty error / empty message). The full stack stays in
 * {@link formatPluginErrorDetail} behind the "复制堆栈" action; this summary is
 * what the toast body carries so the user sees why an operation failed
 * without having to copy the stack first.
 */
export function formatPluginErrorSummary(error: unknown): string | null {
	let raw = "";
	if (error instanceof Error) raw = error.message.trim() || error.name.trim();
	else if (typeof error === "string") raw = error.trim();
	else if (error !== undefined && error !== null) {
		try {
			raw = JSON.stringify(error);
		} catch {
			raw = String(error);
		}
	}
	const firstLine =
		raw
			.split(/\r?\n/)
			.map((line) => line.trim())
			.find((line) => line.length > 0) ?? "";
	if (!firstLine) return null;
	return firstLine.length > PLUGIN_ERROR_SUMMARY_LIMIT
		? `${firstLine.slice(0, PLUGIN_ERROR_SUMMARY_LIMIT - 1)}…`
		: firstLine;
}

/** Format a plugin error for clipboard + console (plugin id/version + stack). */
export function formatPluginErrorDetail(plugin: InstalledPlugin, error: unknown): string {
	const header = `Plugin: ${plugin.id}@${plugin.activeVersion} (${resolvePluginDisplayText(plugin, plugin.name)})`;
	if (error instanceof Error) {
		const stack = error.stack?.trim() || `${error.name}: ${error.message}`;
		return `${header}\n${stack}`;
	}
	if (typeof error === "string" && error.trim()) {
		return `${header}\n${error.trim()}`;
	}
	try {
		return `${header}\n${JSON.stringify(error, null, 2)}`;
	} catch {
		return `${header}\n${String(error)}`;
	}
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
	try {
		if (navigator.clipboard?.writeText) {
			await navigator.clipboard.writeText(text);
			return true;
		}
	} catch {
		// fall through
	}
	try {
		const el = document.createElement("textarea");
		el.value = text;
		el.setAttribute("readonly", "");
		el.style.position = "fixed";
		el.style.left = "-9999px";
		document.body.appendChild(el);
		el.select();
		const ok = document.execCommand("copy");
		document.body.removeChild(el);
		return ok;
	} catch {
		return false;
	}
}

interface SpawnExitListenerEntry {
	readonly pluginId: string;
	readonly pluginVersion: string;
	readonly capabilitySessionId: string;
	readonly listeners: Set<(exit: PluginCommandSpawnExit) => void>;
}

/** Per-spawn exit listeners, fed by a single lazy IPC subscription. */
const spawnExitListeners = new Map<string, SpawnExitListenerEntry>();
let spawnExitSubscribed = false;

function ensureSpawnExitSubscription(): void {
	if (spawnExitSubscribed) return;
	spawnExitSubscribed = true;
	window.astravia.plugins.onCommandSpawnExit((event) => {
		const entry = spawnExitListeners.get(event.spawnId);
		if (!entry) return;
		spawnExitListeners.delete(event.spawnId);
		for (const listener of entry.listeners) {
			try {
				listener({ exitCode: event.exitCode, signal: event.signal });
			} catch (error) {
				logPluginRuntimeError(
					"command exit listener failed",
					{
						pluginId: entry.pluginId,
						pluginVersion: entry.pluginVersion,
						capabilitySessionId: entry.capabilitySessionId,
						stage: "spawn-exit-listener",
						spawnId: event.spawnId,
					},
					error,
				);
			}
		}
	});
}

export function createCommandApi(
	plugin: InstalledPlugin,
	capabilitySessionId: string,
	disposers: Array<() => void>,
): PluginCommandApi {
	const permissions = createPermissionApi(plugin);
	const assertCommandAllowed = (file: unknown): string => {
		if (typeof file !== "string" || file.trim().length === 0) {
			throw new Error("Command file is required");
		}
		if (!plugin.declaredCommands.includes(file)) {
			throw new Error(`Plugin ${plugin.id} command not declared: ${file}`);
		}
		if (!plugin.grantedCommandNames.includes(file)) {
			// User disabled this command — intercept and notify (with a jump to settings).
			showToast({
				variant: "warning",
				title: i18n.t("settings:pluginSettings.commandDisabledTitle"),
				message: i18n.t("settings:pluginSettings.commandDisabledMessage", {
					plugin: resolvePluginDisplayText(plugin, plugin.name),
					file,
				}),
				action: {
					label: i18n.t("settings:pluginSettings.openSettings"),
					onClick: () => {
						void router.navigate({
							to: "/settings/$tab",
							params: { tab: "plugins" },
							search: { section: `plugin-${plugin.id}` },
						});
					},
				},
			});
			throw new Error(`Plugin ${plugin.id} command disabled by user: ${file}`);
		}
		return file;
	};
	return {
		appIcon: async (appName) => {
			permissions.require("agent.command.run");
			if (typeof appName !== "string" || appName.trim().length === 0) return null;
			return window.astravia.plugins.getAppIcon(capabilitySessionId, appName);
		},
		run: (file, args, options) => {
			permissions.require("agent.command.run");
			const allowed = assertCommandAllowed(file);
			return window.astravia.plugins.runCommand(capabilitySessionId, allowed, args ?? [], options);
		},
		spawn: async (file, args, options): Promise<PluginCommandSpawnHandle> => {
			permissions.require("agent.command.spawn");
			const allowed = assertCommandAllowed(file);
			ensureSpawnExitSubscription();
			const result = await window.astravia.plugins.spawnCommand(capabilitySessionId, allowed, args ?? [], options);
			let stopped = false;
			const stop = async (): Promise<void> => {
				if (stopped) return;
				stopped = true;
				await window.astravia.plugins.stopCommandSpawn(capabilitySessionId, result.spawnId);
			};
			// 插件卸载/重载时统一回收（主进程在 reload/disable/uninstall 也会兜底清扫）。
			disposers.push(() => void stop());
			return {
				spawnId: result.spawnId,
				pid: result.pid,
				port: result.port,
				stop,
				status: () => window.astravia.plugins.getCommandSpawnStatus(capabilitySessionId, result.spawnId),
				onExit: (listener) => {
					const entry = spawnExitListeners.get(result.spawnId) ?? {
						pluginId: plugin.id,
						pluginVersion: plugin.activeVersion,
						capabilitySessionId,
						listeners: new Set<(exit: PluginCommandSpawnExit) => void>(),
					};
					entry.listeners.add(listener);
					spawnExitListeners.set(result.spawnId, entry);
					return {
						dispose: () => {
							const current = spawnExitListeners.get(result.spawnId);
							current?.listeners.delete(listener);
							if (current?.listeners.size === 0) spawnExitListeners.delete(result.spawnId);
						},
					};
				},
			};
		},
	};
}

export function createCaptureApi(plugin: InstalledPlugin, disposers: Array<() => void>): PluginCaptureApi {
	const permissions = createPermissionApi(plugin);
	// 记住用过的会话键：插件卸载/重载时把还开着的离屏窗口一并释放
	// （主进程在 reload/disable/uninstall 也会兜底清扫）。
	const sessionKeys = new Set<string>();
	disposers.push(() => {
		for (const key of sessionKeys) void window.astravia.plugins.offscreenRelease(plugin.id, key);
		sessionKeys.clear();
	});
	return {
		offscreen: (options) => {
			permissions.require("capture.offscreen");
			if (typeof options?.sessionKey === "string" && options.sessionKey.length > 0) {
				sessionKeys.add(options.sessionKey);
			}
			return window.astravia.plugins.offscreenCapture(plugin.id, options);
		},
		releaseOffscreen: (sessionKey) => {
			permissions.require("capture.offscreen");
			sessionKeys.delete(sessionKey);
			return window.astravia.plugins.offscreenRelease(plugin.id, sessionKey);
		},
	};
}

/**
 * `ctx.shell`：把本机路径交给外部应用。
 *
 * 平台差异（macOS 的 `open`、Windows 的注册表与 exe 启动、Linux 的 `.desktop`）全在主进程
 * `external-apps` 里。调用走带 capability session 的 IPC：权限由主进程按会话再校验一次，
 * 插件不该、也无法绕过 ctx 直接拿到这项能力。
 */
export function createShellApi(plugin: InstalledPlugin, capabilitySessionId: string): PluginShellApi {
	const permissions = createPermissionApi(plugin);
	const assertTarget = (value: unknown): string | null => {
		if (value === null) return null;
		if (typeof value !== "string" || value.trim().length === 0) {
			throw new Error("Target path must be a non-empty string or null");
		}
		return value;
	};
	const assertAppId = (value: unknown): string => {
		if (typeof value !== "string" || value.trim().length === 0) {
			throw new Error("Application id is required");
		}
		return value;
	};
	return {
		listExternalApplications: async (targetPath) => {
			permissions.require("shell.open-external-app");
			return window.astravia.plugins.listExternalApplications(capabilitySessionId, assertTarget(targetPath));
		},
		openPathWithApplication: async (targetPath, appId, kind) => {
			permissions.require("shell.open-external-app");
			const target = assertTarget(targetPath);
			const id = assertAppId(appId);
			if (kind !== "editor" && kind !== "file-manager" && kind !== "terminal" && kind !== "other") {
				throw new Error(`Unknown application kind: ${String(kind)}`);
			}
			await window.astravia.plugins.openPathWithApplication(capabilitySessionId, target, id, kind);
		},
		openPathWithDefaultApplication: async (targetPath) => {
			permissions.require("shell.open-external-app");
			const target = assertTarget(targetPath);
			if (target === null) throw new Error("Default open requires a target path");
			await window.astravia.plugins.openPathWithDefaultApplication(capabilitySessionId, target);
		},
	};
}
