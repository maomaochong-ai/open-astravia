import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import test from "node:test";
import {
	createWindowsVersionLayout,
	embedPackagedAppIcons,
	validateLayoutVersion,
} from "./windows-version-layout.mjs";

test("createWindowsVersionLayout keeps launcher, pointer, and NSIS compatibility directory at root", async () => {
	const directory = await mkdtemp(join(tmpdir(), "astravia-version-layout-"));
	await mkdir(join(directory, "resources"), { recursive: true });
	await writeFile(join(directory, "Astravia.exe"), "electron");
	await writeFile(join(directory, "resources", "app.asar"), "asar");
	const launcherPath = join(directory, "AstraviaLauncher.exe");
	await writeFile(launcherPath, "launcher");

	await createWindowsVersionLayout(directory, "1.2.3", launcherPath);

	assert.equal(await readFile(join(directory, "Astravia.exe"), "utf8"), "launcher");
	assert.equal(await readFile(join(directory, "versions", "1.2.3", "Astravia.exe"), "utf8"), "electron");
	assert.equal((await stat(join(directory, "resources"))).isDirectory(), true);
	assert.deepEqual(JSON.parse(await readFile(join(directory, "current.json"), "utf8")), { version: "1.2.3" });
});

// 两个 exe 都要带图标：根目录的启动器是用户双击/固定到任务栏的入口，`versions/` 下的
// Electron 本体是快捷方式里真实被启动的进程。后者缺图标时，任务栏固定项会退到
// Electron 自带图。这里用注入的 embed 观察调用目标，不去碰真实 PE 写入
// （那一条由 embed-exe-icon 的用例覆盖）。
test("the packaged Electron executable is branded, not only the launcher", async () => {
	const directory = await mkdtemp(join(tmpdir(), "astravia-version-layout-"));
	await mkdir(join(directory, "resources"), { recursive: true });
	await writeFile(join(directory, "Astravia.exe"), "electron");
	await writeFile(join(directory, "resources", "app.asar"), "asar");
	const launcherPath = join(directory, "AstraviaLauncher.exe");
	await writeFile(launcherPath, "launcher");

	await createWindowsVersionLayout(directory, "1.2.3", launcherPath);

	const branded = [];
	await embedPackagedAppIcons({
		appOutDir: directory,
		version: "1.2.3",
		iconPath: join(directory, "icon.ico"),
		embed: async (file) => {
			branded.push(relative(directory, file));
		},
	});

	assert.deepEqual(branded.sort(), [join("Astravia.exe"), join("versions", "1.2.3", "Astravia.exe")].sort());
});

test("validateLayoutVersion rejects path traversal", () => {
	assert.throws(() => validateLayoutVersion("../1.2.3"), /invalid version/);
	assert.equal(validateLayoutVersion("1.2.3-beta.1"), "1.2.3-beta.1");
});
