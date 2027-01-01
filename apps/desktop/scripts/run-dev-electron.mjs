import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { Socket } from "node:net";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import electronPath from "electron";
import { applyDevExeIcon } from "./embed-exe-icon.mjs";
import { resolveSystemPluginSelection } from "./stage-system-plugins.mjs";

const projectRoot = join(import.meta.dirname, "..");

// Electron 安装被截断（缺 .pak / snapshot）时，渲染层会在启动几十秒后崩掉，只留下一个
// render-process-gone 的退出码，现场看不出是运行时文件没了。启动前先把这件事说清楚。
const requiredElectronRuntimeFiles = [
	"resources.pak",
	"chrome_100_percent.pak",
	"snapshot_blob.bin",
	"v8_context_snapshot.bin",
];

export function findMissingElectronRuntimeFiles(electronBinaryPath, platform = process.platform) {
	// macOS 的 dist 下是 Electron.app 包，布局不同；那边缺文件 Electron 自己会明确报错。
	if (platform === "darwin") return [];
	const distDir = dirname(electronBinaryPath);
	return requiredElectronRuntimeFiles.filter((name) => !existsSync(join(distDir, name)));
}

function resolveRendererPort() {
	const rawPort = process.env.ASTRAVIA_DESKTOP_DEV_PORT ?? "3020";
	const port = Number(rawPort);
	if (!Number.isInteger(port) || port < 1 || port > 65_535) {
		throw new Error(`Invalid ASTRAVIA_DESKTOP_DEV_PORT: ${rawPort}`);
	}
	return port;
}

function waitForExit(child) {
	return new Promise((resolve, reject) => {
		child.once("error", reject);
		child.once("exit", (code, signal) => resolve({ code, signal }));
	});
}

export async function waitForRendererPort(
	port,
	{ timeoutMs = 120_000, retryIntervalMs = 100 } = {},
) {
	const startedAt = Date.now();
	while (Date.now() - startedAt < timeoutMs) {
		if (await canConnect(port)) return;
		await new Promise((resolve) => setTimeout(resolve, retryIntervalMs));
	}
	throw new Error(`Timed out after ${timeoutMs}ms waiting for renderer port 127.0.0.1:${port}`);
}

function canConnect(port) {
	return new Promise((resolve) => {
		const socket = new Socket();
		const finish = (connected) => {
			socket.removeAllListeners();
			socket.destroy();
			resolve(connected);
		};
		socket.setTimeout(1_000);
		socket.once("connect", () => finish(true));
		socket.once("error", () => finish(false));
		socket.once("timeout", () => finish(false));
		socket.connect(port, "127.0.0.1");
	});
}

function resolveConfigRoot(configDirOrPath, homeDirectory) {
	if (configDirOrPath === "~") return homeDirectory;
	if (configDirOrPath.startsWith("~/")) return join(homeDirectory, configDirOrPath.slice(2));
	return isAbsolute(configDirOrPath) ? configDirOrPath : join(homeDirectory, configDirOrPath);
}

export function resolveDevLaunchEnvironment(environment = process.env, homeDirectory = homedir()) {
	const verificationEnabled = environment.ASTRAVIA_UI_VERIFICATION === "1";
	const configDir =
		environment.ASTRAVIA_CONFIG_DIR?.trim() || (verificationEnabled ? ".astravia-ui-verify" : ".astravia-dev");
	// 继承来的 ASTRAVIA_CONFIG_DIR 可能是绝对路径（宿主导出的就是），直接 join 会拼出
	// ~/Users/<name>/... 这种重复前缀的目录。
	const configRoot = resolveConfigRoot(configDir, homeDirectory);
	const configuredUserDataDir = environment.ASTRAVIA_DESKTOP_USER_DATA_DIR?.trim();
	const userDataDir = configuredUserDataDir ? resolve(configuredUserDataDir) : join(configRoot, "electron-user-data");
	// 数据根必须钉在这套配置目录下：getAstraviaHomePath() 里 ASTRAVIA_HOME 优先于
	// ASTRAVIA_CONFIG_DIR，而父进程（已安装的桌面应用、agent shell）会把它导出给子进程。
	// 只设 ASTRAVIA_CONFIG_DIR 的话，dev 实例的实际数据根仍是宿主的 ~/.astravia，
	// 于是两边共用同一份 sessions/插件/action 端点，宿主会被连带重载。
	const configuredHomeDir = environment.ASTRAVIA_DEV_HOME?.trim();
	const homePath = configuredHomeDir ? resolveConfigRoot(configuredHomeDir, homeDirectory) : configRoot;
	return { configDir, userDataDir, homePath };
}

export function resolveDevPluginIds(
	environment = process.env,
	tenantResolver = resolveSystemPluginSelection,
) {
	if (Object.hasOwn(environment, "ASTRAVIA_PLUGIN_DEV")) {
		return environment.ASTRAVIA_PLUGIN_DEV ?? "";
	}
	const tenant = tenantResolver(environment.ASTRAVIA_TENANT, "development");
	return tenant.pluginIds ? Array.from(tenant.pluginIds).sort().join(",") : "";
}

export function resolveDevProcessEnvironment(environment = process.env) {
	return {
		...environment,
		// Keep local action/plugin iteration frictionless without weakening packaged builds.
		// Set to "0" when manually testing the approval flow in development.
		ASTRAVIA_DEV_AUTO_APPROVE_ACTIONS: environment.ASTRAVIA_DEV_AUTO_APPROVE_ACTIONS ?? "1",
		// The dev Vite renderer intentionally uses an unbundled CSP; Electron's dev-only
		// "Insecure Content-Security-Policy" warning otherwise fills DevTools on every reload.
		ELECTRON_DISABLE_SECURITY_WARNINGS: environment.ELECTRON_DISABLE_SECURITY_WARNINGS ?? "true",
	};
}

/** 读 dev 数据根里存的图标 id；配置缺失或不是字符串就当没设。 */
export function readDevAppIconId(homePath, readFile = readFileSync) {
	try {
		const parsed = JSON.parse(readFile(join(homePath, "desktop-config.json"), "utf8"));
		const id = parsed?.appIconId;
		return typeof id === "string" && /^[a-z0-9-]{1,32}$/.test(id) ? id : undefined;
	} catch {
		return undefined;
	}
}

/**
 * dev 壳嵌入 electron.exe 的图标。
 *
 * explorer 给任务栏按钮、固定项与 Alt+Tab 取的是目标 exe 的内嵌图标（见 embed-exe-icon.mjs），
 * 而 dev 跑的就是被反复重写图标的 electron.exe。以前这里写死出厂 `icon.ico`，于是设置里
 * 换成红色/动物/像素之后，任务栏与通知区域那一排仍是出厂水滴——选中的 id 压根没参与。
 *
 * 按分组目录扫一遍同名 `.ico`，既拿到同一张图又不用在脚本里再维护一份 id → 分组映射。
 * 配置读不出、id 是旧版本残留、或该组没产 `.ico` 时，回退出厂图标。
 */
export function resolveDevExeIconPath({ projectRoot, homePath, readIconId = readDevAppIconId }) {
	const buildDir = join(projectRoot, "build");
	const iconId = readIconId(homePath);
	if (iconId) {
		const iconsDir = join(buildDir, "icons");
		let groups = [];
		try {
			groups = readdirSync(iconsDir, { withFileTypes: true })
				.filter((entry) => entry.isDirectory())
				.map((entry) => entry.name);
		} catch {
			groups = [];
		}
		for (const group of groups) {
			const candidate = join(iconsDir, group, `${iconId}.ico`);
			if (existsSync(candidate)) return candidate;
		}
	}
	return join(buildDir, "icon.ico");
}

async function main() {
	const rendererPort = resolveRendererPort();
	const rendererUrl = `http://127.0.0.1:${rendererPort}`;
	await waitForRendererPort(rendererPort);

	const { configDir, homePath, userDataDir } = resolveDevLaunchEnvironment();
	const pluginIds = resolveDevPluginIds();
	const electronArgs = [];
	if (process.env.ASTRAVIA_UI_VERIFICATION === "1") {
		if (process.env.ASTRAVIA_DESKTOP_RUNTIME_CANARY === "1") {
			electronArgs.push("--disable-gpu");
			electronArgs.push("--no-sandbox");
		}
	}
	electronArgs.push(`--user-data-dir=${userDataDir}`);
	electronArgs.push(join(projectRoot, "dist", "main", "index.js"));

	console.log(`[dev] data home: ${homePath}`);
	const missingRuntimeFiles = findMissingElectronRuntimeFiles(electronPath);
	if (missingRuntimeFiles.length > 0) {
		throw new Error(
			`Electron 运行时被截断，缺少 ${missingRuntimeFiles.join("、")}（${dirname(electronPath)}）。` +
				"渲染进程会在启动后崩溃或界面缺资源；用 `node node_modules/electron/install.js` 重装，" +
				"下载不通时把本地缓存里的 electron-<版本>-<平台>.zip 解压到该目录。",
		);
	}
	// 任务栏固定项的图标取自目标 exe 的内嵌资源，不是窗口 setIcon。dev 跑的 electron.exe
	// 自带 Electron 图标，所以启动前把它换成当前选中的应用图标（而不是固定的出厂图）。
	if (process.platform === "win32") {
		try {
			const exeIconPath = resolveDevExeIconPath({ projectRoot, homePath });
			console.log(`[dev] exe icon ← ${relative(projectRoot, exeIconPath)}`);
			await applyDevExeIcon({
				exePath: electronPath,
				iconPath: exeIconPath,
				projectRoot,
			});
		} catch (error) {
			console.warn(`[dev] 嵌入应用图标失败（不影响启动）：${error?.message ?? error}`);
		}
	}
	const electronProcess = spawn(electronPath, electronArgs, {
		cwd: projectRoot,
		env: {
			...resolveDevProcessEnvironment(),
			ASTRAVIA_CONFIG_DIR: configDir,
			// 显式钉住数据根，不让宿主导出的 ASTRAVIA_HOME 透进来。
			ASTRAVIA_HOME: homePath,
			ASTRAVIA_DESKTOP_DEV_URL: rendererUrl,
			ASTRAVIA_PLUGIN_DEV: pluginIds,
		},
		stdio: "inherit",
	});
	for (const signal of ["SIGINT", "SIGTERM"]) {
		process.once(signal, () => electronProcess.kill(signal));
	}
	const electronResult = await waitForExit(electronProcess);
	if (electronResult.signal) {
		process.exitCode = 1;
		return;
	}
	process.exitCode = electronResult.code ?? 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
