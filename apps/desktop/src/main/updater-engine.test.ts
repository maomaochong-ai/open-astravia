import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CURRENT_APP_INSTALLER_FILE_NAME, type ProgressInfo, type UpdateInfo } from "builder-util-runtime";
import type { AppUpdater, ResolvedUpdateFileInfo } from "electron-updater";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { InnoWindowsUpdateController } from "./inno-windows-update";
import { ElectronUpdaterEngine, type NativeMacUpdateEvents, type UpdateFeedFallback } from "./updater-engine";

const temporaryRoots: string[] = [];

// 内置安装器的回退分支只在 macOS 上走，其它平台跑到这条用例只会是假失败。
const macOnly = it.skipIf(process.platform !== "darwin");

describe("ElectronUpdaterEngine", () => {
	afterEach(async () => {
		await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
	});

	it("installs downloaded updates silently and relaunches the app", async () => {
		const quitAndInstall = vi.fn();
		const updater = {
			on: vi.fn(),
			quitAndInstall,
		} as unknown as AppUpdater;
		const engine = new ElectronUpdaterEngine(updater);

		await engine.quitAndInstall();

		expect(quitAndInstall).toHaveBeenCalledWith(true, true);
	});

	// macOS 的窗口 close 守卫默认把关闭改成隐藏，而 Squirrel.Mac 走 NSApp terminate
	// 语义：任何一个窗口 preventDefault 都会取消整个终止流程，ShipIt 于是永远等不到
	// 进程退出，用户看到「点了立即重启但没退出，手动重启还是旧版本」。
	// prepareQuit 是异步的（要跑完退出清理），必须 await 完再交给安装器：
	// 没 await 的话 before-quit 仍会走 app.exit(0)，抢在 Squirrel.Mac 拉起
	// ShipIt 之前打死进程，表现为「退出了但版本没变」。
	it("awaits the quit preparation before handing off to Squirrel.Mac", async () => {
		const order: string[] = [];
		const updater = {
			on: vi.fn(),
			quitAndInstall: vi.fn(() => {
				order.push("quitAndInstall");
			}),
		} as unknown as AppUpdater;
		const prepareQuit = vi.fn(async () => {
			await new Promise((resolve) => setTimeout(resolve, 5));
			order.push("prepareQuit");
		});
		const engine = new ElectronUpdaterEngine(updater, undefined, undefined, { prepare: prepareQuit });

		await engine.quitAndInstall();

		expect(order).toEqual(["prepareQuit", "quitAndInstall"]);
	});

	// 交棒后必须再等安装器接手才结束进程：立刻硬 exit 会赶在 Squirrel 提交 launchd
	// 作业之前（实测 41ms），而完全不 exit 则本进程挂着 sidecar 等句柄不会自行退出，
	// launchd 又要等目标退出才 spawn ShipIt——两种都实测失败过。
	it("hands the quit to the installer before exiting", async () => {
		const order: string[] = [];
		const updater = {
			on: vi.fn(),
			quitAndInstall: vi.fn(() => {
				order.push("quitAndInstall");
			}),
		} as unknown as AppUpdater;
		const engine = new ElectronUpdaterEngine(updater, undefined, undefined, {
			prepare: () => {
				order.push("prepare");
			},
			handOff: async (mode) => {
				order.push(`handOff:${mode}`);
				return "started";
			},
			exit: (code) => {
				order.push(`exit:${code}`);
			},
		});

		await engine.quitAndInstall();

		// 不带 mac 安装目标时：macOS 仍可能交给 Squirrel，其余平台走 electron-updater。
		const mode = process.platform === "darwin" ? "mac-squirrel" : "electron-updater";
		expect(order).toEqual(["prepare", "quitAndInstall", `handOff:${mode}`, "exit:0"]);
	});

	it("marks the app as quitting before activating the Inno update", async () => {
		const order: string[] = [];
		const updateInfo: UpdateInfo = {
			version: "1.2.3",
			files: [{ url: "Astravia-1.2.3-win-x64.exe", sha512: "hash", size: 42 }],
			path: "Astravia-1.2.3-win-x64.exe",
			sha512: "installer",
			releaseDate: new Date().toISOString(),
		};
		const updater = {
			on: vi.fn(),
			off: vi.fn(),
			checkForUpdates: vi.fn().mockResolvedValue({ isUpdateAvailable: true, updateInfo }),
			updateInfoAndProvider: { provider: { resolveFiles: vi.fn().mockReturnValue([]) } },
			downloadedUpdateHelper: null,
		} as unknown as AppUpdater;
		const innoUpdate = {
			select: vi.fn().mockReturnValue({ assetFileName: "Astravia-1.2.3-win-x64.exe", totalBytes: 42 }),
			prepareDownloadedInstaller: vi.fn(),
			activate: vi.fn(() => {
				order.push("activate");
			}),
		} as unknown as InnoWindowsUpdateController;
		const prepareQuit = vi.fn(() => {
			order.push("prepareQuit");
		});
		// Windows 后台更新必须走正常 quit 流程：`app.relaunch()` 只在 quit 路径 spawn，
		// 以前在这里直接 `app.exit(0)` 把刚登记的 relaunch 吞掉，指针指向新版但新进程
		// 从未启动，用户重开时 launcher 又按 pending 回滚成旧版。
		const handOff = vi.fn(async (mode: string) => {
			order.push(`handOff:${mode}`);
			return "exiting" as const;
		});
		const exit = vi.fn();
		const engine = new ElectronUpdaterEngine(updater, innoUpdate, undefined, {
			prepare: prepareQuit,
			handOff,
			exit,
		});

		await engine.checkForUpdates();
		await engine.quitAndInstall();

		expect(order).toEqual(["prepareQuit", "activate", "handOff:windows-inno"]);
		// 退出已交给 handOff（它负责 app.quit + 宽限硬退），引擎不能再抢一步 exit。
		expect(exit).not.toHaveBeenCalled();
	});

	it("waits for Squirrel.Mac to stage the update before reporting download completion", async () => {
		let updateDownloadedListener: (() => void) | undefined;
		const nativeMacUpdateEvents: NativeMacUpdateEvents = {
			onUpdateDownloaded: (listener) => {
				updateDownloadedListener = listener;
				return () => {
					if (updateDownloadedListener === listener) updateDownloadedListener = undefined;
				};
			},
			onError: () => () => {},
		};
		const updater = {
			on: vi.fn(),
			off: vi.fn(),
			downloadUpdate: vi.fn().mockResolvedValue(["/tmp/Astravia.zip"]),
		} as unknown as AppUpdater;
		const engine = new ElectronUpdaterEngine(updater, undefined, nativeMacUpdateEvents);
		const onStaging = vi.fn();
		const onProgress = vi.fn();
		const download = engine.downloadUpdate(onProgress, onStaging);
		const progressListener = vi.mocked(updater.on).mock.calls.find(([event]) => event === "download-progress")?.[1] as
			| ((progress: ProgressInfo) => void)
			| undefined;
		progressListener?.({ bytesPerSecond: 1, delta: 1, percent: 100, total: 1, transferred: 1 });
		// 网络阶段压缩到 0～90%，剩下的 10% 留给 Squirrel.Mac 的暂存。
		expect(onProgress).toHaveBeenCalledWith(expect.objectContaining({ percent: 90 }));
		let completed = false;
		void download.promise.then(() => {
			completed = true;
		});

		await vi.waitFor(() => expect(onStaging).toHaveBeenCalledOnce());
		expect(completed).toBe(false);
		updateDownloadedListener?.();

		await expect(download.promise).resolves.toEqual(["/tmp/Astravia.zip"]);
		expect(completed).toBe(true);
	});

	it("reports native Squirrel.Mac staging failures", async () => {
		let errorListener: ((error: Error) => void) | undefined;
		const nativeMacUpdateEvents: NativeMacUpdateEvents = {
			onUpdateDownloaded: () => () => {},
			onError: (listener) => {
				errorListener = listener;
				return () => {
					if (errorListener === listener) errorListener = undefined;
				};
			},
		};
		const updater = {
			on: vi.fn(),
			off: vi.fn(),
			downloadUpdate: vi.fn().mockResolvedValue(["/tmp/Astravia.zip"]),
		} as unknown as AppUpdater;
		const engine = new ElectronUpdaterEngine(updater, undefined, nativeMacUpdateEvents);
		const download = engine.downloadUpdate(vi.fn());

		errorListener?.(new Error("native staging failed"));

		await expect(download.promise).rejects.toThrow("native staging failed");
	});

	it("falls back to the built-in installer when Squirrel.Mac refuses an unsigned bundle", async () => {
		const root = await mkdtemp(join(tmpdir(), "astravia-unsigned-engine-"));
		temporaryRoots.push(root);
		const pendingDir = join(root, "pending");
		await mkdir(pendingDir, { recursive: true });
		const assetName = "Astravia-1.2.3-arm64-mac.zip";
		await writeFile(join(pendingDir, assetName), "zip-bytes", "utf8");

		const updateInfo: UpdateInfo = {
			version: "1.2.3",
			files: [{ url: assetName, sha512: "hash", size: 42 }],
			path: assetName,
			sha512: "zip",
			releaseDate: new Date().toISOString(),
		};
		const updater = {
			on: vi.fn(),
			off: vi.fn(),
			checkForUpdates: vi.fn().mockResolvedValue({ isUpdateAvailable: true, updateInfo }),
			// Squirrel 把 ZIP 喂完之后验签失败，electron-updater 以 reject 收场。
			downloadUpdate: vi
				.fn()
				.mockRejectedValue(new Error("code has no resources but signature indicates they must be present")),
			quitAndInstall: vi.fn(),
			updateInfoAndProvider: { provider: { resolveFiles: vi.fn().mockReturnValue([]) } },
			downloadedUpdateHelper: { cacheDir: root, cacheDirForPendingUpdate: pendingDir },
		} as unknown as AppUpdater;
		const launch = vi.fn().mockResolvedValue("/cache/install-Astravia-1.2.3-arm64-mac.sh");
		const engine = new ElectronUpdaterEngine(
			updater,
			undefined,
			undefined,
			{},
			{
				appPath: "/Applications/Astravia.app",
				cacheRoot: join(root, "cache"),
				preferBuiltIn: true,
				launch,
			},
		);

		await engine.checkForUpdates();

		// 下载与哈希校验都已成功：不能把 Squirrel 的验签失败当成「下载失败」。
		await expect(engine.downloadUpdate(vi.fn()).promise).resolves.toEqual([join(pendingDir, assetName)]);

		await engine.quitAndInstall();

		expect(launch).toHaveBeenCalledWith({
			appPath: "/Applications/Astravia.app",
			archivePath: join(pendingDir, assetName),
			cacheRoot: join(root, "cache"),
			scriptName: "Astravia-1.2.3-arm64-mac",
		});
		// 绝不能再交给 Squirrel：那条路对未签名包必然失败。
		expect(vi.mocked(updater.quitAndInstall)).not.toHaveBeenCalled();
	});

	// 内置安装器的回退分支只在 macOS 上走（win 上模式固定为 electron-updater），
	// 在其它平台跑这条用例只会得到假失败。
	macOnly("falls back to the built-in installer when the Squirrel handoff never starts", async () => {
		// 实测失败形态：验签失败 → ShipIt 作业没提交 → handOff 返回 job-missing。
		// 旧实现此时直接 app.exit(0)，用户看到的就是「应用退出、什么都没装、重开还是旧版」。
		const root = await mkdtemp(join(tmpdir(), "astravia-unsigned-engine-"));
		temporaryRoots.push(root);
		const pendingDir = join(root, "pending");
		await mkdir(pendingDir, { recursive: true });
		const assetName = "Astravia-1.2.3-arm64-mac.zip";
		await writeFile(join(pendingDir, assetName), "zip-bytes", "utf8");

		const updateInfo: UpdateInfo = {
			version: "1.2.3",
			files: [{ url: assetName, sha512: "hash", size: 42 }],
			path: assetName,
			sha512: "zip",
			releaseDate: new Date().toISOString(),
		};
		const updater = {
			on: vi.fn(),
			off: vi.fn(),
			checkForUpdates: vi.fn().mockResolvedValue({ isUpdateAvailable: true, updateInfo }),
			downloadUpdate: vi.fn().mockResolvedValue([join(pendingDir, assetName)]),
			quitAndInstall: vi.fn(),
			updateInfoAndProvider: { provider: { resolveFiles: vi.fn().mockReturnValue([]) } },
			downloadedUpdateHelper: { cacheDir: root, cacheDirForPendingUpdate: pendingDir },
		} as unknown as AppUpdater;
		const launch = vi.fn().mockResolvedValue("/cache/install.sh");
		const order: string[] = [];
		const engine = new ElectronUpdaterEngine(
			updater,
			undefined,
			undefined,
			{
				prepare: () => {
					order.push("prepare");
				},
				handOff: async (mode) => {
					order.push(`handOff:${mode}`);
					return mode === "mac-squirrel" ? "unavailable" : "started";
				},
				exit: () => {
					order.push("exit");
				},
			},
			{
				appPath: "/Applications/Astravia.app",
				cacheRoot: join(root, "cache"),
				// 探针漏判（实测发生过）：先走 Squirrel，交棒失败后才回退。
				preferBuiltIn: false,
				launch,
			},
		);

		await engine.checkForUpdates();
		await expect(engine.downloadUpdate(vi.fn()).promise).resolves.toEqual([join(pendingDir, assetName)]);
		await engine.quitAndInstall();

		// 内置安装器必须真的被拉起来，而且进程最后才算退出。
		expect(launch).toHaveBeenCalledWith(
			expect.objectContaining({
				appPath: "/Applications/Astravia.app",
				archivePath: join(pendingDir, assetName),
			}),
		);
		expect(order).toEqual(["prepare", "handOff:mac-squirrel", "handOff:mac-built-in", "exit"]);
	});

	it("installs an unsigned bundle when Squirrel only reports an error event", async () => {
		// 真实复现路径：electron-updater 把 ZIP 喂完 Squirrel 就 resolve，验签失败稍后才以
		// error 事件到达（构造函数里只记日志）。只靠 catch 认领 ZIP 的话，这一步会漏，
		// quitAndInstall() 退回 Squirrel——进度到 100%、退出、重开还是旧版本，全程无报错。
		const root = await mkdtemp(join(tmpdir(), "astravia-unsigned-engine-"));
		temporaryRoots.push(root);
		const pendingDir = join(root, "pending");
		await mkdir(pendingDir, { recursive: true });
		const assetName = "Astravia-1.2.3-arm64-mac.zip";
		await writeFile(join(pendingDir, assetName), "zip-bytes", "utf8");

		const updateInfo: UpdateInfo = {
			version: "1.2.3",
			files: [{ url: assetName, sha512: "hash", size: 42 }],
			path: assetName,
			sha512: "zip",
			releaseDate: new Date().toISOString(),
		};
		const updater = {
			on: vi.fn(),
			off: vi.fn(),
			checkForUpdates: vi.fn().mockResolvedValue({ isUpdateAvailable: true, updateInfo }),
			// 关键差异：Promise 正常 resolve，失败只体现在 error 事件上。
			downloadUpdate: vi.fn().mockResolvedValue([join(pendingDir, assetName)]),
			quitAndInstall: vi.fn(),
			updateInfoAndProvider: { provider: { resolveFiles: vi.fn().mockReturnValue([]) } },
			downloadedUpdateHelper: { cacheDir: root, cacheDirForPendingUpdate: pendingDir },
		} as unknown as AppUpdater;
		const launch = vi.fn().mockResolvedValue("/cache/install-Astravia-1.2.3-arm64-mac.sh");
		const engine = new ElectronUpdaterEngine(
			updater,
			undefined,
			undefined,
			{},
			{
				appPath: "/Applications/Astravia.app",
				cacheRoot: join(root, "cache"),
				preferBuiltIn: true,
				launch,
			},
		);

		await engine.checkForUpdates();
		await expect(engine.downloadUpdate(vi.fn()).promise).resolves.toEqual([join(pendingDir, assetName)]);

		await engine.quitAndInstall();

		expect(launch).toHaveBeenCalledWith({
			appPath: "/Applications/Astravia.app",
			archivePath: join(pendingDir, assetName),
			cacheRoot: join(root, "cache"),
			scriptName: "Astravia-1.2.3-arm64-mac",
		});
		expect(vi.mocked(updater.quitAndInstall)).not.toHaveBeenCalled();
	});

	it("refuses to install an unsigned macOS update with no staged archive", async () => {
		// 认领失败时必须报错：退回 Squirrel 只会静默地什么都不装。
		const root = await mkdtemp(join(tmpdir(), "astravia-unsigned-engine-"));
		temporaryRoots.push(root);
		const updater = {
			on: vi.fn(),
			off: vi.fn(),
			checkForUpdates: vi.fn().mockResolvedValue(null),
			downloadUpdate: vi.fn(),
			quitAndInstall: vi.fn(),
			downloadedUpdateHelper: { cacheDir: root, cacheDirForPendingUpdate: join(root, "pending") },
		} as unknown as AppUpdater;
		const launch = vi.fn().mockResolvedValue("/cache/install.sh");
		const engine = new ElectronUpdaterEngine(
			updater,
			undefined,
			undefined,
			{ prepare: vi.fn(), handOff: vi.fn() },
			{
				appPath: "/Applications/Astravia.app",
				cacheRoot: join(root, "cache"),
				preferBuiltIn: true,
				launch,
			},
		);

		await expect(engine.quitAndInstall()).rejects.toThrow(/no staged archive/u);
		expect(launch).not.toHaveBeenCalled();
		expect(vi.mocked(updater.quitAndInstall)).not.toHaveBeenCalled();
	});

	it("finds the pending ZIP when the manifest lists another architecture first", async () => {
		const root = await mkdtemp(join(tmpdir(), "astravia-unsigned-engine-"));
		temporaryRoots.push(root);
		const pendingDir = join(root, "pending");
		await mkdir(pendingDir, { recursive: true });
		// 清单里的第一个文件是 x64，本机实际下载的是 arm64。
		await writeFile(join(pendingDir, "Astravia-1.2.3-arm64-mac.zip"), "arm64", "utf8");
		const updateInfo: UpdateInfo = {
			version: "1.2.3",
			files: [{ url: "Astravia-1.2.3-mac.zip", sha512: "hash", size: 42 }],
			path: "Astravia-1.2.3-mac.zip",
			sha512: "zip",
			releaseDate: new Date().toISOString(),
		};
		const updater = {
			on: vi.fn(),
			off: vi.fn(),
			checkForUpdates: vi.fn().mockResolvedValue({ isUpdateAvailable: true, updateInfo }),
			downloadUpdate: vi.fn().mockRejectedValue(new Error("code has no resources")),
			quitAndInstall: vi.fn(),
			updateInfoAndProvider: { provider: { resolveFiles: vi.fn().mockReturnValue([]) } },
			downloadedUpdateHelper: { cacheDir: root, cacheDirForPendingUpdate: pendingDir },
		} as unknown as AppUpdater;
		const launch = vi.fn().mockResolvedValue("/cache/install.sh");
		const engine = new ElectronUpdaterEngine(
			updater,
			undefined,
			undefined,
			{},
			{
				appPath: "/Applications/Astravia.app",
				cacheRoot: join(root, "cache"),
				preferBuiltIn: true,
				launch,
			},
		);

		await engine.checkForUpdates();
		await expect(engine.downloadUpdate(vi.fn()).promise).resolves.toEqual([
			join(pendingDir, "Astravia-1.2.3-arm64-mac.zip"),
		]);
	});

	it("去掉更新源说明开头的版本标题，其余内容原样保留", async () => {
		const updateInfo = {
			version: "1.2.3",
			files: [],
			path: "x",
			sha512: "x",
			releaseDate: new Date().toISOString(),
			releaseNotes: "<h1>Astravia 1.2.3</h1><h2>新增</h2><ul><li>功能 A</li></ul>",
		} as unknown as UpdateInfo;
		const updater = {
			on: vi.fn(),
			off: vi.fn(),
			checkForUpdates: vi.fn().mockResolvedValue({ isUpdateAvailable: true, updateInfo }),
		} as unknown as AppUpdater;
		const result = await new ElectronUpdaterEngine(updater).checkForUpdates();
		expect(result?.hasUpdate && result.info.releaseNote).toBe("## 新增\n\n- 功能 A");
	});

	it("跨多个版本更新时最新一版作正文，更早的各版单独列出", async () => {
		const bilingual = (version: string, en: string, zh: string) =>
			[
				`<h1>Astravia ${version}</h1>`,
				`<h2>English</h2><h3>New</h3><ul><li>${en}</li></ul>`,
				`<h2>中文</h2><h3>新增</h3><ul><li>${zh}</li></ul>`,
			].join("");
		const updateInfo = {
			version: "0.6.25",
			files: [],
			path: "x",
			sha512: "x",
			releaseDate: new Date().toISOString(),
			releaseNotes: [
				{ version: "0.6.25", note: bilingual("0.6.25", "Feature C", "功能 C") },
				{ version: "0.6.24", note: null },
				{ version: "0.6.23", note: bilingual("0.6.23", "Feature B", "功能 B") },
			],
		} as unknown as UpdateInfo;
		const updater = {
			on: vi.fn(),
			off: vi.fn(),
			checkForUpdates: vi.fn().mockResolvedValue({ isUpdateAvailable: true, updateInfo }),
		} as unknown as AppUpdater;

		const engine = new ElectronUpdaterEngine(updater, undefined, undefined, undefined, undefined, () => "zh");
		expect(updater.fullChangelog).toBe(true);
		const result = await engine.checkForUpdates();
		expect(result?.hasUpdate && result.info.releaseNote).toBe("### 新增\n\n- 功能 C");
		// 没有正文的 0.6.24 跳过。
		expect(result?.hasUpdate && result.info.earlierReleaseNotes).toEqual([
			{ version: "0.6.23", note: "### 新增\n\n- 功能 B" },
		]);
	});

	it("只有一版说明时不列更早的版本", async () => {
		const updateInfo = {
			version: "0.6.25",
			files: [],
			path: "x",
			sha512: "x",
			releaseDate: new Date().toISOString(),
			releaseNotes: [{ version: "0.6.25", note: "<h1>Astravia 0.6.25</h1><h2>新增</h2><ul><li>功能 A</li></ul>" }],
		} as unknown as UpdateInfo;
		const updater = {
			on: vi.fn(),
			off: vi.fn(),
			checkForUpdates: vi.fn().mockResolvedValue({ isUpdateAvailable: true, updateInfo }),
		} as unknown as AppUpdater;
		const result = await new ElectronUpdaterEngine(updater).checkForUpdates();
		expect(result?.hasUpdate && result.info.releaseNote).toBe("## 新增\n\n- 功能 A");
		expect(result?.hasUpdate && result.info.earlierReleaseNotes).toBeUndefined();
	});

	it("双语说明只保留界面语言那一段", async () => {
		const updateInfo = {
			version: "1.2.3",
			files: [],
			path: "x",
			sha512: "x",
			releaseDate: new Date().toISOString(),
			releaseNotes: [
				"<h1>Astravia 1.2.3</h1>",
				"<h2>English</h2><h3>New</h3><ul><li>A keycap component.</li></ul>",
				"<h2>中文</h2><h3>新增</h3><ul><li>新的键帽组件。</li></ul>",
			].join(""),
		} as unknown as UpdateInfo;
		const updater = {
			on: vi.fn(),
			off: vi.fn(),
			checkForUpdates: vi.fn().mockResolvedValue({ isUpdateAvailable: true, updateInfo }),
		} as unknown as AppUpdater;

		const zh = await new ElectronUpdaterEngine(
			updater,
			undefined,
			undefined,
			undefined,
			undefined,
			() => "zh",
		).checkForUpdates();
		expect(zh?.hasUpdate && zh.info.releaseNote).toBe("### 新增\n\n- 新的键帽组件。");

		const en = await new ElectronUpdaterEngine(
			updater,
			undefined,
			undefined,
			undefined,
			undefined,
			() => "en",
		).checkForUpdates();
		expect(en?.hasUpdate && en.info.releaseNote).toBe("### New\n\n- A keycap component.");
	});

	it("passes provider-resolved asset URLs to the Inno updater", async () => {
		const updateInfo: UpdateInfo = {
			version: "1.2.3",
			files: [{ url: "Astravia-1.2.3-win-x64.exe", sha512: "hash", size: 42 }],
			path: "Astravia-1.2.3-win-x64.exe",
			sha512: "installer",
			releaseDate: new Date().toISOString(),
		};
		const resolvedFiles: Array<ResolvedUpdateFileInfo> = [
			{
				url: new URL("https://releases.example.com/Astravia-1.2.3-win-x64.exe"),
				info: updateInfo.files[0],
			},
		];
		const select = vi.fn().mockReturnValue({
			assetFileName: "Astravia-1.2.3-win-x64.exe",
			totalBytes: 42,
		});
		const prepareDownloadedInstaller = vi.fn().mockResolvedValue(["C:\\staged\\Astravia.exe"]);
		const activate = vi.fn();
		const updater = {
			on: vi.fn(),
			off: vi.fn(),
			checkForUpdates: vi.fn().mockResolvedValue({
				isUpdateAvailable: true,
				updateInfo,
			}),
			downloadUpdate: vi.fn().mockResolvedValue(["C:\\pending\\Astravia-1.2.3-win-x64.exe"]),
			updateInfoAndProvider: {
				provider: {
					resolveFiles: vi.fn().mockReturnValue(resolvedFiles),
				},
			},
			downloadedUpdateHelper: null,
		} as unknown as AppUpdater;
		const innoUpdate = {
			select,
			prepareDownloadedInstaller,
			activate,
		} as unknown as InnoWindowsUpdateController;
		const engine = new ElectronUpdaterEngine(updater, innoUpdate);

		await expect(engine.checkForUpdates()).resolves.toEqual({
			hasUpdate: true,
			info: {
				version: "1.2.3",
				releaseNote: undefined,
				assetFileName: "Astravia-1.2.3-win-x64.exe",
				totalBytes: 42,
			},
		});
		expect(select).toHaveBeenCalledWith(updateInfo, resolvedFiles);

		await expect(engine.downloadUpdate(vi.fn()).promise).resolves.toEqual(["C:\\staged\\Astravia.exe"]);
		expect(prepareDownloadedInstaller).toHaveBeenCalledWith(
			"C:\\pending\\Astravia-1.2.3-win-x64.exe",
			expect.any(Function),
			expect.any(AbortSignal),
		);
		await engine.quitAndInstall();
		expect(activate).toHaveBeenCalledOnce();
	});

	it("reports Inno preparation failures instead of launching the installer UI", async () => {
		const updateInfo: UpdateInfo = {
			version: "1.2.3",
			files: [{ url: "Astravia-1.2.3-win-x64.exe", sha512: "hash", size: 42 }],
			path: "Astravia-1.2.3-win-x64.exe",
			sha512: "installer",
			releaseDate: new Date().toISOString(),
		};
		const quitAndInstall = vi.fn();
		const updater = {
			on: vi.fn(),
			off: vi.fn(),
			quitAndInstall,
			checkForUpdates: vi.fn().mockResolvedValue({
				isUpdateAvailable: true,
				updateInfo,
			}),
			downloadUpdate: vi.fn().mockResolvedValue(["C:\\pending\\Astravia-1.2.3-win-x64.exe"]),
			updateInfoAndProvider: {
				provider: {
					resolveFiles: vi.fn().mockReturnValue([
						{
							url: new URL("https://releases.example.com/Astravia-1.2.3-win-x64.exe"),
							info: updateInfo.files[0],
						},
					]),
				},
			},
			downloadedUpdateHelper: null,
		} as unknown as AppUpdater;
		const innoUpdate = {
			select: vi.fn().mockReturnValue({
				assetFileName: "Astravia-1.2.3-win-x64.exe",
				totalBytes: 42,
			}),
			prepareDownloadedInstaller: vi.fn().mockRejectedValue(new Error("incomplete Inno version")),
			activate: vi.fn(),
		} as unknown as InnoWindowsUpdateController;
		const engine = new ElectronUpdaterEngine(updater, innoUpdate);

		await engine.checkForUpdates();
		await expect(engine.downloadUpdate(vi.fn()).promise).rejects.toThrow("incomplete Inno version");
		expect(quitAndInstall).not.toHaveBeenCalled();
	});

	it("promotes the differential cache baseline before running Inno Setup", async () => {
		const root = await mkdtemp(join(tmpdir(), "astravia-updater-engine-"));
		temporaryRoots.push(root);
		const cacheDir = join(root, "cache");
		const installerPath = join(cacheDir, "pending", "Astravia-1.2.3-win-x64.exe");
		await mkdir(join(cacheDir, "pending"), { recursive: true });
		await writeFile(installerPath, "new installer");
		await writeFile(join(cacheDir, CURRENT_APP_INSTALLER_FILE_NAME), "old installer");
		const updateInfo: UpdateInfo = {
			version: "1.2.3",
			files: [{ url: "Astravia-1.2.3-win-x64.exe", sha512: "hash", size: 42 }],
			path: "Astravia-1.2.3-win-x64.exe",
			sha512: "installer",
			releaseDate: new Date().toISOString(),
		};
		const prepareDownloadedInstaller = vi.fn(async () => {
			expect(await readFile(join(cacheDir, CURRENT_APP_INSTALLER_FILE_NAME), "utf8")).toBe("new installer");
			throw new Error("Inno Setup interrupted");
		});
		const updater = {
			on: vi.fn(),
			off: vi.fn(),
			checkForUpdates: vi.fn().mockResolvedValue({
				isUpdateAvailable: true,
				updateInfo,
			}),
			downloadUpdate: vi.fn().mockResolvedValue([installerPath]),
			updateInfoAndProvider: {
				provider: {
					resolveFiles: vi.fn().mockReturnValue([
						{
							url: new URL("https://releases.example.com/Astravia-1.2.3-win-x64.exe"),
							info: updateInfo.files[0],
						},
					]),
				},
			},
			downloadedUpdateHelper: { cacheDir },
		} as unknown as AppUpdater;
		const innoUpdate = {
			select: vi.fn().mockReturnValue({
				assetFileName: "Astravia-1.2.3-win-x64.exe",
				totalBytes: 42,
			}),
			prepareDownloadedInstaller,
			activate: vi.fn(),
		} as unknown as InnoWindowsUpdateController;
		const engine = new ElectronUpdaterEngine(updater, innoUpdate);

		await engine.checkForUpdates();
		await expect(engine.downloadUpdate(vi.fn()).promise).rejects.toThrow("Inno Setup interrupted");
		expect(prepareDownloadedInstaller).toHaveBeenCalledOnce();
	});

	it("retries the update check on the fallback feed when the primary feed fails", async () => {
		const updateInfo: UpdateInfo = {
			version: "1.2.3",
			files: [{ url: "Astravia-1.2.3.exe", sha512: "hash", size: 42 }],
			path: "Astravia-1.2.3.exe",
			sha512: "installer",
			releaseDate: new Date().toISOString(),
		};
		const checkForUpdates = vi
			.fn()
			.mockRejectedValueOnce(new Error("403 Forbidden"))
			.mockResolvedValueOnce({ isUpdateAvailable: true, updateInfo });
		const setFeedURL = vi.fn();
		const updater = {
			on: vi.fn(),
			off: vi.fn(),
			setFeedURL,
			checkForUpdates,
			updateInfoAndProvider: { provider: { resolveFiles: vi.fn().mockReturnValue([]) } },
			downloadedUpdateHelper: null,
		} as unknown as AppUpdater;
		const fallback: UpdateFeedFallback = {
			primary: { provider: "generic", url: "https://dl.example.com/app", useMultipleRangeRequest: true },
			fallback: { provider: "github", owner: "example", repo: "example", releaseType: "release" },
		};
		const engine = new ElectronUpdaterEngine(updater, undefined, undefined, {}, undefined, () => "en", fallback);

		const result = await engine.checkForUpdates();

		expect(result).toMatchObject({ hasUpdate: true, info: { version: "1.2.3" } });
		expect(checkForUpdates).toHaveBeenCalledTimes(2);
		expect(setFeedURL).toHaveBeenCalledWith(fallback.fallback);
	});

	it("falls back and retries the download once when the primary download fails", async () => {
		const updateInfo: UpdateInfo = {
			version: "1.2.3",
			files: [{ url: "Astravia-1.2.3.exe", sha512: "hash", size: 42 }],
			path: "Astravia-1.2.3.exe",
			sha512: "installer",
			releaseDate: new Date().toISOString(),
		};
		const checkForUpdates = vi.fn().mockResolvedValue({ isUpdateAvailable: true, updateInfo });
		const downloadUpdate = vi
			.fn()
			.mockRejectedValueOnce(new Error("403 Forbidden"))
			.mockResolvedValueOnce(["C:\\updates\\Astravia-1.2.3.exe"]);
		const setFeedURL = vi.fn();
		const updater = {
			on: vi.fn(),
			off: vi.fn(),
			setFeedURL,
			checkForUpdates,
			downloadUpdate,
			updateInfoAndProvider: { provider: { resolveFiles: vi.fn().mockReturnValue([]) } },
			downloadedUpdateHelper: null,
		} as unknown as AppUpdater;
		const fallback: UpdateFeedFallback = {
			primary: { provider: "generic", url: "https://dl.example.com/app" },
			fallback: { provider: "github", owner: "example", repo: "example", releaseType: "release" },
		};
		const engine = new ElectronUpdaterEngine(updater, undefined, undefined, {}, undefined, () => "en", fallback);

		await engine.checkForUpdates();
		await expect(engine.downloadUpdate(vi.fn()).promise).resolves.toEqual(["C:\\updates\\Astravia-1.2.3.exe"]);

		expect(setFeedURL).toHaveBeenCalledWith(fallback.fallback);
		// 换源后必须重新检查，拿到备用源解析出的安装包地址
		expect(checkForUpdates).toHaveBeenCalledTimes(2);
		expect(downloadUpdate).toHaveBeenCalledTimes(2);
	});
});
