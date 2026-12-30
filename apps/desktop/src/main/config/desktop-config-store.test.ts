import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ASTRAVIA_HOME_ENV } from "@astravia/action-rpc";
import { DEFAULT_SESSION_EXECUTION_MODE } from "@astravia/runtime-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DESKTOP_DEFAULT_EXECUTION_MODE } from "../../shared/execution-mode-defaults.js";

const temporaryRoots: string[] = [];
let previousHome: string | undefined;

/** desktop-config.json 的路径在模块加载时算好，所以每个用例重置模块并重设 ASTRAVIA_HOME。 */
async function loadStoreWithConfig(config: Record<string, unknown> | undefined): Promise<
	typeof import("./desktop-config-store.js") & {
		readDisk: () => Promise<Record<string, unknown>>;
		overwriteDisk: (config: Record<string, unknown>) => Promise<void>;
	}
> {
	const home = await mkdtemp(join(tmpdir(), "astravia-config-"));
	temporaryRoots.push(home);
	process.env[ASTRAVIA_HOME_ENV] = home;
	if (config) {
		await writeFile(join(home, "desktop-config.json"), JSON.stringify(config), "utf8");
	}
	vi.resetModules();
	const store = await import("./desktop-config-store.js");
	const readDisk = async () =>
		JSON.parse(await readFile(join(home, "desktop-config.json"), "utf8")) as Record<string, unknown>;
	const overwriteDisk = (next: Record<string, unknown>) =>
		writeFile(join(home, "desktop-config.json"), JSON.stringify(next), "utf8");
	return { ...store, readDisk, overwriteDisk };
}

beforeEach(() => {
	previousHome = process.env[ASTRAVIA_HOME_ENV];
});

afterEach(async () => {
	if (previousHome === undefined) delete process.env[ASTRAVIA_HOME_ENV];
	else process.env[ASTRAVIA_HOME_ENV] = previousHome;
	await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("defaultAgentMode 兼容旧字段名", () => {
	it("只有旧 agentMode 字段的配置仍能读出", async () => {
		const store = await loadStoreWithConfig({ agentMode: "coding" });
		expect((await store.readDesktopConfig()).defaultAgentMode).toBe("coding");
	}, 20_000);

	it("新字段优先于旧字段", async () => {
		const store = await loadStoreWithConfig({ agentMode: "coding", defaultAgentMode: "work" });
		expect((await store.readDesktopConfig()).defaultAgentMode).toBe("work");
	});

	it("两个字段都没有时回落 work", async () => {
		const store = await loadStoreWithConfig({});
		expect((await store.readDesktopConfig()).defaultAgentMode).toBe("work");
	});

	it("配置文件不存在时回落 work", async () => {
		const store = await loadStoreWithConfig(undefined);
		expect((await store.readDesktopConfig()).defaultAgentMode).toBe("work");
	});
});

describe("Astravia 应用操作始终开启", () => {
	it("旧配置里写过 astraviaCli: false 时读出仍为 true", async () => {
		const store = await loadStoreWithConfig({
			experimental: { astraviaCli: false, promptPrediction: true, agentSkills: false },
		});
		expect((await store.readDesktopConfig()).experimental).toEqual({
			astraviaCli: true,
			promptPrediction: true,
			agentSkills: false,
		});
	});
});

describe("desktop config schema migration", () => {
	it("migrates an unversioned config to v2 and writes the new preferences back", async () => {
		const store = await loadStoreWithConfig({ projects: [], fieldFromNewerVersion: { keep: true } });
		const config = await store.readDesktopConfig();
		expect(config.schemaVersion).toBe(3);
		expect(config.notificationPreferences).toEqual({
			soundEnabled: true,
			systemScope: "away-from-session",
			soundScope: "always",
			soundVolume: 60,
			events: {
				completed: { systemEnabled: true, soundId: "soft-chime" },
				failed: { systemEnabled: true, soundId: "soft-chime" },
				actionRequired: { systemEnabled: true, soundId: "soft-chime" },
			},
		});
		expect(await store.readDisk()).toMatchObject({
			schemaVersion: 3,
			fieldFromNewerVersion: { keep: true },
		});
	});

	it("normalizes invalid notification preferences", async () => {
		const store = await loadStoreWithConfig({
			schemaVersion: 2,
			notificationPreferences: {
				systemScope: "sometimes",
				soundScope: "always",
				soundVolume: 150,
				events: { completed: { systemEnabled: false, soundId: "from-disk" } },
			},
		});
		expect((await store.readDesktopConfig()).notificationPreferences).toEqual({
			soundEnabled: true,
			systemScope: "away-from-session",
			soundScope: "always",
			soundVolume: 100,
			events: {
				completed: { systemEnabled: false, soundId: "soft-chime" },
				failed: { systemEnabled: true, soundId: "soft-chime" },
				actionRequired: { systemEnabled: true, soundId: "soft-chime" },
			},
		});
	});

	it("preserves a future schema and unknown fields across read-modify-write", async () => {
		const store = await loadStoreWithConfig({
			schemaVersion: 7,
			future: { keep: true },
			notificationPreferences: {
				systemScope: "always",
				soundScope: "always",
				soundVolume: 50,
				futurePreference: "keep",
				events: {
					completed: { systemEnabled: true, soundId: null, futureEventPreference: "keep" },
					futureEvent: { future: true },
				},
			},
		});
		const config = await store.readDesktopConfig();
		expect(config.schemaVersion).toBe(7);
		await store.updateDesktopConfig((current) => ({ ...current, debugMode: true }));
		expect(await store.readDisk()).toMatchObject({
			schemaVersion: 7,
			future: { keep: true },
			debugMode: true,
			notificationPreferences: {
				futurePreference: "keep",
				events: {
					completed: { futureEventPreference: "keep" },
					futureEvent: { future: true },
				},
			},
		});
	});
});

describe("写回配置不丢本版本不认识的字段", () => {
	// 新旧版本共用同一份 ~/.astravia：旧版读配置时按白名单解析，不认识的字段（如 0.5.58 之于
	// sshHosts）不进内存，随后任何一次写回都会把它从磁盘上抹掉。
	it("读改写之后，磁盘上未知字段原样保留", async () => {
		const future = { hosts: [{ id: "h1", target: "user@example" }] };
		const store = await loadStoreWithConfig({ projects: [], fieldFromNewerVersion: future });
		await store.updateDesktopConfig((current) => ({ ...current, debugMode: true }));
		const disk = await store.readDisk();
		expect(disk.fieldFromNewerVersion).toEqual(future);
		expect(disk.debugMode).toBe(true);
	});

	it("已知字段显式置空仍能删除", async () => {
		const store = await loadStoreWithConfig({ projects: [], remoteControl: { cloudEnabled: true, devices: [] } });
		await store.updateDesktopConfig((current) => ({ ...current, remoteControl: undefined }));
		expect((await store.readDisk()).remoteControl).toBeUndefined();
	});

	it("并发更新不同字段时在最新配置上依次执行", async () => {
		const store = await loadStoreWithConfig({ projects: [], debugMode: false, language: "zh-CN" });
		let releaseFirst!: () => void;
		const firstCanFinish = new Promise<void>((resolve) => {
			releaseFirst = resolve;
		});
		let firstStarted!: () => void;
		const firstDidStart = new Promise<void>((resolve) => {
			firstStarted = resolve;
		});

		const first = store.updateDesktopConfig(async (current) => {
			firstStarted();
			await firstCanFinish;
			return { ...current, debugMode: true };
		});
		await firstDidStart;
		const second = store.updateDesktopConfig((current) => ({ ...current, language: "en" }));
		releaseFirst();

		await Promise.all([first, second]);
		expect(await store.readDisk()).toMatchObject({ debugMode: true, language: "en" });
	});

	it("读取会等待排在它前面的配置更新并返回最新快照", async () => {
		const store = await loadStoreWithConfig({ projects: [], debugMode: false });
		let releaseUpdate!: () => void;
		const updateCanFinish = new Promise<void>((resolve) => {
			releaseUpdate = resolve;
		});
		let updateStarted!: () => void;
		const updateDidStart = new Promise<void>((resolve) => {
			updateStarted = resolve;
		});

		const update = store.updateDesktopConfig(async (current) => {
			updateStarted();
			await updateCanFinish;
			return { ...current, debugMode: true };
		});
		await updateDidStart;
		const read = store.readDesktopConfig();
		releaseUpdate();

		await expect(update).resolves.toMatchObject({ debugMode: true });
		await expect(read).resolves.toMatchObject({ debugMode: true });
	});

	it("一次更新失败不会阻断后续配置更新", async () => {
		const store = await loadStoreWithConfig({ projects: [], debugMode: false });

		const failed = store.updateDesktopConfig(() => {
			throw new Error("injected failure");
		});
		const recovered = store.updateDesktopConfig((current) => ({ ...current, debugMode: true }));

		await expect(failed).rejects.toThrow("injected failure");
		await expect(recovered).resolves.toMatchObject({ debugMode: true });
		expect(await store.readDisk()).toMatchObject({ debugMode: true });
	});
});

describe("SSH 主机单独存放，旧版本整份覆盖 desktop-config 也抹不掉", () => {
	// 0.5.58 与开发版共用 ~/.astravia：它按自己的白名单重写 desktop-config.json，
	// 不认识的 sshHosts 随之消失。主机列表放在旧版本不知道的文件里才躲得开。
	const host = { id: "h1", label: "构建机", target: "build-01", source: "manual" as const };

	it("旧版整份覆盖 desktop-config 后，主机仍在", async () => {
		const store = await loadStoreWithConfig({ projects: [] });
		await store.writeSshHosts([host]);
		await store.overwriteDisk({ projects: [], language: "zh-CN" });
		expect((await store.readDesktopConfig()).sshHosts).toEqual([host]);
		expect(store.readConfigSync().sshHosts).toEqual([host]);
	});

	it("老配置里的 sshHosts 在第一次写回时迁出，此后不再依赖 desktop-config", async () => {
		const store = await loadStoreWithConfig({ projects: [], sshHosts: [host] });
		const config = await store.readDesktopConfig();
		expect(config.sshHosts).toEqual([host]);
		await store.updateDesktopConfig((current) => ({ ...current, debugMode: true }));
		expect((await store.readDisk()).sshHosts).toBeUndefined();
		await store.overwriteDisk({ projects: [] });
		expect((await store.readDesktopConfig()).sshHosts).toEqual([host]);
	});

	it("其他设置更新不会盖掉刚改过的主机列表", async () => {
		const store = await loadStoreWithConfig({ projects: [] });
		await store.writeSshHosts([host]);
		const moved = { ...host, target: "build-02" };
		await store.writeSshHosts([moved]);
		await store.updateDesktopConfig((current) => ({ ...current, debugMode: true }));
		expect((await store.readDesktopConfig()).sshHosts).toEqual([moved]);
	});
});

describe("remote device and pairing persistence", () => {
	it("reads legacy IDs and keeps a stable device separate from current and pending pairings", async () => {
		const store = await loadStoreWithConfig({
			projects: [],
			remoteControl: {
				cloudEnabled: false,
				devices: [
					{ id: "legacy", name: "Phone", mobileSecretHash: "h", mobileIdentityKey: "key", createdAt: 1 },
					{
						id: "stable",
						pairingId: "current-pairing",
						pairedAt: 9,
						name: "Custom",
						renamed: true,
						desktopControl: false,
						mobileSecretHash: "h2",
						mobileIdentityKey: "key2",
						createdAt: 2,
					},
				],
				pendingPairings: [
					{ pairingId: "pending", mobileSecretHash: "h3", expiresAt: 123 },
					{ pairingId: "invalid-identity", mobileSecretHash: "h", expiresAt: 123, mobileIdentityKey: 42 },
					{ pairingId: "invalid-expiry", mobileSecretHash: "h", expiresAt: "tomorrow" },
				],
			},
		});
		const remote = (await store.readDesktopConfig()).remoteControl!;
		expect(remote.devices[0]).toMatchObject({ id: "legacy", pairingId: "legacy", pairedAt: 1 });
		expect(remote.devices[1]).toMatchObject({
			id: "stable",
			pairingId: "current-pairing",
			pairedAt: 9,
			renamed: true,
			desktopControl: false,
			createdAt: 2,
		});
		expect(remote.pendingPairings).toEqual([{ pairingId: "pending", mobileSecretHash: "h3", expiresAt: 123 }]);
		await store.updateDesktopConfig((config) => ({ ...config, remoteControl: remote }));
		expect((await store.readDesktopConfig()).remoteControl).toEqual(remote);
	});
});

describe("linkOpenTarget", () => {
	it("读回用户选的值", async () => {
		const store = await loadStoreWithConfig({ linkOpenTarget: "system" });
		expect((await store.readDesktopConfig()).linkOpenTarget).toBe("system");
	});

	it("没写过时是内置浏览器：最不容易「点了什么都不发生」", async () => {
		const store = await loadStoreWithConfig({});
		expect((await store.readDesktopConfig()).linkOpenTarget).toBe("builtin");
	});

	it("写坏的值当成没写过，不会把链接送到不存在的地方", async () => {
		const store = await loadStoreWithConfig({ linkOpenTarget: "external-app" });
		expect((await store.readDesktopConfig()).linkOpenTarget).toBe("builtin");
		expect(store.normalizeLinkOpenTarget("system")).toBe("system");
		expect(store.normalizeLinkOpenTarget(undefined)).toBe("builtin");
		expect(store.normalizeLinkOpenTarget(42)).toBe("builtin");
	});

	it("改完之后落盘，重启还在", async () => {
		const store = await loadStoreWithConfig({});
		await store.updateDesktopConfig((current) => ({ ...current, linkOpenTarget: "system" }));
		expect((await store.readDisk()).linkOpenTarget).toBe("system");
	});
});

/**
 * 设置页「自动标题 / 输入预测专用模型」落在 `sessionAssistance` 上。
 * 它曾经既不在 `DesktopConfig` 里、也不在 CONFIG_SET 白名单里：`config.set` 返回成功、
 * 偏好永远读不到，选项看着能选实际不起作用。
 */
describe("sessionAssistance 偏好", () => {
	it("读回两组专用模型，缺省时为 undefined", async () => {
		const store = await loadStoreWithConfig({
			sessionAssistance: { promptPrediction: { modelKey: "provider/fast", reasoning: "low" } },
		});
		const config = await store.readDesktopConfig();
		expect(config.sessionAssistance).toEqual({ promptPrediction: { modelKey: "provider/fast", reasoning: "low" } });

		const empty = await loadStoreWithConfig({});
		expect((await empty.readDesktopConfig()).sessionAssistance).toBeUndefined();
	});

	it("坏条目单条丢弃，不让整份偏好变 undefined", async () => {
		const store = await loadStoreWithConfig({
			sessionAssistance: {
				title: { modelKey: "没有斜杠" },
				promptPrediction: { modelKey: "provider/fast" },
			},
		});
		expect((await store.readDesktopConfig()).sessionAssistance).toEqual({
			promptPrediction: { modelKey: "provider/fast" },
		});
	});

	it("写进文件后重启仍能读回", async () => {
		const store = await loadStoreWithConfig({});
		await store.updateDesktopConfig((current) => ({
			...current,
			sessionAssistance: { title: { modelKey: "provider/cheap" } },
		}));
		expect((await store.readDisk()).sessionAssistance).toEqual({ title: { modelKey: "provider/cheap" } });
		expect((await store.readDesktopConfig()).sessionAssistance).toEqual({ title: { modelKey: "provider/cheap" } });
	});
});

describe("WSL host persistence", () => {
	it("WSL 条目读回来还是 WSL，不会变成一台叫 Ubuntu 的 ssh 主机", async () => {
		const store = await loadStoreWithConfig({ projects: [] });
		const wsl = { kind: "wsl" as const, id: "w1", label: "Ubuntu", target: "Ubuntu", source: "manual" as const };
		await store.writeSshHosts([wsl]);

		expect(store.readConfigSync().sshHosts).toEqual([wsl]);
		expect((await store.readDesktopConfig()).sshHosts).toEqual([wsl]);
	});

	it("手工编辑出来的 WSL 条目不会连 ssh 专有字段一起读回来", async () => {
		const store = await loadStoreWithConfig({ projects: [] });
		await writeFile(
			join(process.env[ASTRAVIA_HOME_ENV] ?? "", "ssh-hosts.json"),
			JSON.stringify({
				version: 1,
				hosts: [
					{
						kind: "wsl",
						id: "w1",
						label: "Ubuntu",
						target: "Ubuntu",
						source: "manual",
						port: 2222,
						identityFile: "~/.ssh/id_ed25519",
						authMethod: "password",
					},
				],
			}),
			"utf8",
		);

		expect(store.readConfigSync().sshHosts).toEqual([
			{ kind: "wsl", id: "w1", label: "Ubuntu", target: "Ubuntu", source: "manual" },
		]);
	});
});

describe("readConfigSync mtime 缓存与一致性", () => {
	it("连续读取隔离调用方修改，写回与外部覆盖时立即失效", async () => {
		const store = await loadStoreWithConfig({ projects: [{ path: "/a" }], debugMode: false });
		const first = store.readConfigSync();
		expect(first.debugMode).toBe(false);
		expect(first.projects).toEqual([{ path: "/a" }]);

		first.projects.push({ path: "/mutated" });
		expect(store.readConfigSync().projects).toEqual([{ path: "/a" }]);

		await store.updateDesktopConfig((current) => ({ ...current, debugMode: true }));
		expect(store.readConfigSync().debugMode).toBe(true);

		await store.overwriteDisk({ projects: [{ path: "/b" }], debugMode: false });
		expect(store.readConfigSync()).toMatchObject({ projects: [{ path: "/b" }], debugMode: false });

		const host = { id: "h-cache", label: "Build", target: "build-cache", source: "manual" as const };
		await store.writeSshHosts([host]);
		expect(store.readConfigSync().sshHosts).toEqual([host]);
	});
});

describe("defaultExecutionMode Schema v3 默认沙盒与迁移", () => {
	it("T12: Desktop 默认执行模式常量与 runtime-core 保持一致", () => {
		expect(DESKTOP_DEFAULT_EXECUTION_MODE).toBe(DEFAULT_SESSION_EXECUTION_MODE);
		expect(DESKTOP_DEFAULT_EXECUTION_MODE).toBe("sandbox");
	});

	it("T1: 无配置文件时默认 sandbox 且来源为 factory", async () => {
		const store = await loadStoreWithConfig(undefined);
		const config = await store.readDesktopConfig();
		expect(config.defaultExecutionMode).toBe("sandbox");
		expect(config.executionModeDefaultSource).toBe("factory");
	});

	it("T2: v2 的 full-access 迁移到 v3 时保持 full-access 并标记 legacy-unconfirmed", async () => {
		const store = await loadStoreWithConfig({ schemaVersion: 2, defaultExecutionMode: "full-access" });
		const config = await store.readDesktopConfig();
		expect(config.defaultExecutionMode).toBe("full-access");
		expect(config.executionModeDefaultSource).toBe("legacy-unconfirmed");
		expect((await store.readDisk()).schemaVersion).toBe(3);
	});

	it("T3: v2 sandbox 迁为 user，缺字段迁为 factory，v1 full-access 连续迁移后为 legacy-unconfirmed", async () => {
		const sandboxStore = await loadStoreWithConfig({ schemaVersion: 2, defaultExecutionMode: "sandbox" });
		expect(await sandboxStore.readDesktopConfig()).toMatchObject({
			defaultExecutionMode: "sandbox",
			executionModeDefaultSource: "user",
		});

		const missingStore = await loadStoreWithConfig({ schemaVersion: 2 });
		expect(await missingStore.readDesktopConfig()).toMatchObject({
			defaultExecutionMode: "sandbox",
			executionModeDefaultSource: "factory",
		});

		const v1Store = await loadStoreWithConfig({ defaultExecutionMode: "full-access" });
		expect(await v1Store.readDesktopConfig()).toMatchObject({
			defaultExecutionMode: "full-access",
			executionModeDefaultSource: "legacy-unconfirmed",
		});
	});

	it("迁移到沙盒时记下时间点，用户之后主动改默认值才清除", async () => {
		const before = Date.now();
		const store = await loadStoreWithConfig({ schemaVersion: 2, defaultExecutionMode: "full-access" });
		expect((await store.readDesktopConfig()).fullAccessForSessionsBefore).toBeUndefined();

		await store.updateDesktopConfig((current) => store.withUserExecutionMode(current, "sandbox"));
		const cutoff = (await store.readDesktopConfig()).fullAccessForSessionsBefore;
		expect(cutoff).toBeGreaterThanOrEqual(before);
		await store.updateDesktopConfig((current) => store.withUserExecutionMode(current, "sandbox"));
		expect((await store.readDesktopConfig()).fullAccessForSessionsBefore).toBe(cutoff);

		await store.updateDesktopConfig((current) => store.withUserExecutionMode(current, "full-access"));
		await store.updateDesktopConfig((current) => store.withUserExecutionMode(current, "sandbox"));
		expect((await store.readDesktopConfig()).fullAccessForSessionsBefore).toBeUndefined();

		const missingStore = await loadStoreWithConfig({ schemaVersion: 2 });
		expect((await missingStore.readDesktopConfig()).fullAccessForSessionsBefore).toBeGreaterThanOrEqual(before);
	});

	it("T4: 损坏 JSON 与非法枚举值回落 sandbox", async () => {
		const corruptStore = await loadStoreWithConfig({});
		const home = process.env[ASTRAVIA_HOME_ENV]!;
		await writeFile(join(home, "desktop-config.json"), "{invalid json", "utf8");
		expect((await corruptStore.readDesktopConfig()).defaultExecutionMode).toBe("sandbox");

		const invalidEnumStore = await loadStoreWithConfig({ schemaVersion: 3, defaultExecutionMode: "foo" });
		expect((await invalidEnumStore.readDesktopConfig()).defaultExecutionMode).toBe("sandbox");
	});

	it("T5: withUserExecutionMode 写入 user 来源且无关更新不覆盖来源", async () => {
		const store = await loadStoreWithConfig({ schemaVersion: 3 });
		await store.updateDesktopConfig((current) => store.withUserExecutionMode(current, "full-access"));
		expect(await store.readDesktopConfig()).toMatchObject({
			defaultExecutionMode: "full-access",
			executionModeDefaultSource: "user",
		});

		await store.updateDesktopConfig((current) => ({ ...current, debugMode: true }));
		expect(await store.readDesktopConfig()).toMatchObject({
			defaultExecutionMode: "full-access",
			executionModeDefaultSource: "user",
		});
	});
});

describe("设置页持久化字段", () => {
	it("inputMcpReferences 缺省为关，写入后读回仍为开", async () => {
		const store = await loadStoreWithConfig({ projects: [] });
		expect((await store.readDesktopConfig()).inputMcpReferences).toBe(false);

		await store.updateDesktopConfig((current) => ({ ...current, inputMcpReferences: true }));
		expect((await store.readDesktopConfig()).inputMcpReferences).toBe(true);
		expect(store.readConfigSync().inputMcpReferences).toBe(true);

		const truthyStore = await loadStoreWithConfig({ projects: [], inputMcpReferences: "yes" });
		expect((await truthyStore.readDesktopConfig()).inputMcpReferences).toBe(false);
	});

	it("worktreeCleanup 写入后从磁盘与同步缓存都能读回", async () => {
		const store = await loadStoreWithConfig({ projects: [] });
		const cleanup = { maxKept: 5, idleDays: 14 };
		await store.updateDesktopConfig((current) => ({ ...current, worktreeCleanup: cleanup }));

		expect((await store.readDesktopConfig()).worktreeCleanup).toEqual(cleanup);
		expect(store.readConfigSync().worktreeCleanup).toEqual(cleanup);
		expect((await store.readDisk()).worktreeCleanup).toEqual(cleanup);
	});
});

describe("图片生成模型选择归一化", () => {
	it("模型选择与固定 Provider/Model 互斥，固定偏好优先", async () => {
		const { normalizeImageGeneration } = await loadStoreWithConfig(undefined);
		expect(normalizeImageGeneration({ textToImageModelChoice: true })).toEqual({ textToImageModelChoice: true });
		expect(normalizeImageGeneration({ imageToImageModelChoice: true })).toEqual({ imageToImageModelChoice: true });
		// 选了模型选择就丢弃残留的模型偏好。
		expect(normalizeImageGeneration({ textToImageModelChoice: true, textToImageModelId: "stale/model" })).toEqual({
			textToImageModelChoice: true,
		});
		// 显式固定 Provider 时模型选择不生效。
		expect(
			normalizeImageGeneration({
				textToImageModelChoice: true,
				textToImageProviderId: "remote:images",
				textToImageModelId: "m-1",
			}),
		).toEqual({ textToImageProviderId: "remote:images", textToImageModelId: "m-1" });
		// 非布尔值忽略。
		expect(normalizeImageGeneration({ imageToImageModelChoice: "yes" })).toEqual({});
	});
});
