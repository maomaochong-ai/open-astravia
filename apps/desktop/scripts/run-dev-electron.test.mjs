import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
	findMissingElectronRuntimeFiles,
	readDevAppIconId,
	resolveDevExeIconPath,
	resolveDevLaunchEnvironment,
} from "./run-dev-electron.mjs";

const home = "/Users/tester";

test("pins the dev data home under the dev config dir even when the host exports ASTRAVIA_HOME", () => {
	// 宿主导出的 ASTRAVIA_HOME 优先级高于 ASTRAVIA_CONFIG_DIR：透进来就会和宿主共用 sessions。
	const env = resolveDevLaunchEnvironment({ ASTRAVIA_HOME: "/Users/tester/.astravia" }, home);

	assert.equal(env.configDir, ".astravia-dev");
	assert.equal(env.homePath, "/Users/tester/.astravia-dev");
	assert.equal(env.userDataDir, "/Users/tester/.astravia-dev/electron-user-data");
});

test("keeps the data home aligned when ASTRAVIA_CONFIG_DIR is overridden", () => {
	const env = resolveDevLaunchEnvironment(
		{ ASTRAVIA_HOME: "/Users/tester/.astravia", ASTRAVIA_CONFIG_DIR: ".astravia-smoke" },
		home,
	);

	assert.equal(env.configDir, ".astravia-smoke");
	assert.equal(env.homePath, "/Users/tester/.astravia-smoke");
});

test("pins the data home to the verification config dir during ui verification", () => {
	const env = resolveDevLaunchEnvironment({ ASTRAVIA_UI_VERIFICATION: "1", ASTRAVIA_HOME: "/Users/tester/.astravia" }, home);

	assert.equal(env.configDir, ".astravia-ui-verify");
	assert.equal(env.homePath, "/Users/tester/.astravia-ui-verify");
});

test("honours an explicit ASTRAVIA_DEV_HOME escape hatch", () => {
	const env = resolveDevLaunchEnvironment(
		{ ASTRAVIA_HOME: "/Users/tester/.astravia", ASTRAVIA_DEV_HOME: "/Volumes/scratch/dev-home" },
		home,
	);

	assert.equal(env.homePath, "/Volumes/scratch/dev-home");
	assert.equal(env.configDir, ".astravia-dev");
});

test("resolves an explicit desktop user data dir independently of the data home", () => {
	const env = resolveDevLaunchEnvironment(
		{ ASTRAVIA_DESKTOP_USER_DATA_DIR: "/Volumes/scratch/user-data" },
		home,
	);

	assert.equal(env.userDataDir, "/Volumes/scratch/user-data");
	assert.equal(env.homePath, "/Users/tester/.astravia-dev");
});

test("treats an inherited absolute ASTRAVIA_CONFIG_DIR as the config root, not a child of home", () => {
	// 已安装的桌面应用导出的就是绝对路径；直接 join 会拼出 ~/Users/<name>/... 这种重复前缀。
	const env = resolveDevLaunchEnvironment(
		{ ASTRAVIA_HOME: "/Users/tester/.astravia", ASTRAVIA_CONFIG_DIR: "/Users/tester/.astravia-dev" },
		home,
	);

	assert.equal(env.homePath, "/Users/tester/.astravia-dev");
	assert.equal(env.userDataDir, "/Users/tester/.astravia-dev/electron-user-data");
});

test("expands a tilde-prefixed dev home against the passed home directory", () => {
	const env = resolveDevLaunchEnvironment({ ASTRAVIA_DEV_HOME: "~/scratch/dev-home" }, home);

	assert.equal(env.homePath, "/Users/tester/scratch/dev-home");
});

// explorer 给任务栏按钮/固定项/Alt+Tab 取的是目标 exe 的内嵌图标，而 dev 跑的 electron.exe
// 每次启动都会被重写一次图标。写死出厂图标时，设置里换成红/动物/像素后任务栏仍是出厂水滴。
test("dev 壳把当前选中的图标嵌入 electron.exe", () => {
	const projectRoot = mkdtempSync(join(tmpdir(), "astravia-dev-icon-"));
	const homePath = mkdtempSync(join(tmpdir(), "astravia-dev-home-"));
	try {
		mkdirSync(join(projectRoot, "build", "icons", "pixel"), { recursive: true });
		writeFileSync(join(projectRoot, "build", "icons", "pixel", "coding.ico"), "x");
		writeFileSync(join(homePath, "desktop-config.json"), JSON.stringify({ appIconId: "coding" }));

		assert.equal(readDevAppIconId(homePath), "coding");
		assert.equal(
			resolveDevExeIconPath({ projectRoot, homePath }),
			join(projectRoot, "build", "icons", "pixel", "coding.ico"),
		);
	} finally {
		rmSync(projectRoot, { recursive: true, force: true });
		rmSync(homePath, { recursive: true, force: true });
	}
});

test("配置缺失、损坏或 id 没有产物时回退出厂图标", () => {
	const projectRoot = mkdtempSync(join(tmpdir(), "astravia-dev-icon-"));
	const homePath = mkdtempSync(join(tmpdir(), "astravia-dev-home-"));
	try {
		mkdirSync(join(projectRoot, "build", "icons", "pixel"), { recursive: true });
		writeFileSync(join(projectRoot, "build", "icons", "pixel", "coding.ico"), "x");
		const fallback = join(projectRoot, "build", "icon.ico");

		// 还没选过（没有配置文件）。
		assert.equal(resolveDevExeIconPath({ projectRoot, homePath }), fallback);

		// 配置被截断，读不出一份 JSON。
		writeFileSync(join(homePath, "desktop-config.json"), "{oops");
		assert.equal(resolveDevExeIconPath({ projectRoot, homePath }), fallback);

		// 图标 id 被新版删掉了，同组没这个 .ico。
		writeFileSync(join(homePath, "desktop-config.json"), JSON.stringify({ appIconId: "removed-icon" }));
		assert.equal(resolveDevExeIconPath({ projectRoot, homePath }), fallback);
	} finally {
		rmSync(projectRoot, { recursive: true, force: true });
		rmSync(homePath, { recursive: true, force: true });
	}
});

// Electron 安装被截断时只会在启动几十秒后报一个 render-process-gone 退出码，
// 所以启动前自己查 dist，把「缺文件」变成一句能看懂的错误。
test("reports the runtime files a truncated Electron install is missing", () => {
	const dist = mkdtempSync(join(tmpdir(), "astravia-electron-dist-"));
	const runtimeFiles = ["resources.pak", "chrome_100_percent.pak", "snapshot_blob.bin", "v8_context_snapshot.bin"];
	try {
		for (const name of runtimeFiles) writeFileSync(join(dist, name), "x");
		const electronBinary = join(dist, "electron.exe");
		assert.deepEqual(findMissingElectronRuntimeFiles(electronBinary, "win32"), []);

		rmSync(join(dist, "resources.pak"));
		rmSync(join(dist, "snapshot_blob.bin"));
		assert.deepEqual(findMissingElectronRuntimeFiles(electronBinary, "win32"), ["resources.pak", "snapshot_blob.bin"]);
		// macOS 的 dist 是 .app 包，布局不同，不在这里判。
		assert.deepEqual(findMissingElectronRuntimeFiles(electronBinary, "darwin"), []);
	} finally {
		rmSync(dist, { recursive: true, force: true });
	}
});
