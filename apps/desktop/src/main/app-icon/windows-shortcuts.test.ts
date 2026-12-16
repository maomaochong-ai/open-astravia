import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	buildShortcutRewriteScript,
	shortcutDirectories,
	stableAppIconPath,
	syncWindowsShortcutIcons,
} from "./windows-shortcuts";

describe("stableAppIconPath", () => {
	it("hangs off userData so it survives app upgrades", () => {
		expect(stableAppIconPath("C:/Users/me/AppData/Roaming/Astravia", "coding")).toBe(
			join("C:/Users/me/AppData/Roaming/Astravia", "app-icon-coding.ico"),
		);
	});

	// 回归：文件名里必须带图标 id。一直用同一个文件名时，换图标后快捷方式的 IconLocation
	// 字符串完全相同，改写脚本会当成已同步而跳过——Windows 继续用缓存里的旧位图，
	// 用户看到的就是「切了但没变」。
	it("gives each icon id its own file so the rewrite is actually observable", () => {
		const dir = "C:/Users/me/AppData/Roaming/Astravia";
		expect(stableAppIconPath(dir, "coding")).not.toBe(stableAppIconPath(dir, "default"));
	});
});

describe("buildShortcutRewriteScript", () => {
	const script = buildShortcutRewriteScript({
		iconPath: "C:/Users/me/AppData/Roaming/Astravia/app-icon.ico",
		appExecutables: ["Astravia.exe"],
		directories: [{ path: "C:/pin" }, { path: "C:/desktop" }],
	});

	it("only touches shortcuts whose target is this app", () => {
		// 同一目录下别的应用快捷方式必须原样保留：脚本按 exe 文件名过滤。
		expect(script).toContain("$targets = @('Astravia.exe')");
		expect(script).toContain("if ($targets -notcontains $targetName) { continue }");
	});

	it("skips shortcuts already pointing at the icon and counts the rest", () => {
		expect(script).toContain("if ($shortcut.IconLocation -eq $icon) { continue }");
		expect(script).toContain("$shortcut.IconLocation = $icon");
		expect(script).toContain("Write-Output $changed");
		// 单个快捷方式只读/被占用时不能把整轮改写停在那里。
		expect(script).toContain("} catch { continue }");
	});

	// 回归：安装器把开始菜单快捷方式建在 `{group}\\Astravia\\Astravia.lnk`，只扫目录第一层时
	// 它永远碰不到，从开始菜单固定的任务栏按钮就一直停在出厂图标。
	it("recurses only into directories that ask for it", () => {
		const mixed = buildShortcutRewriteScript({
			iconPath: "C:/Users/me/AppData/Roaming/Astravia/app-icon.ico",
			appExecutables: ["Astravia.exe"],
			directories: [{ path: "C:/pin" }, { path: "C:/start-menu", recursive: true }],
		});
		expect(mixed).toContain("$dirs = @('C:/pin')");
		expect(mixed).toContain("$deepDirs = @('C:/start-menu')");
		expect(mixed).toContain("Get-ChildItem -LiteralPath $dir -Filter '*.lnk' -File -Recurse -ErrorAction");
		// 桌面不能递归：用户桌面上可能有任意大的目录，递归扫它会把脚本拖到数秒。
		expect(mixed).not.toContain("$dirs = @('C:/start-menu')");
	});

	it("escapes quotes in paths instead of building a broken command", () => {
		const escaped = buildShortcutRewriteScript({
			iconPath: "C:/it's here/app-icon.ico",
			appExecutables: ["Astravia.exe"],
			directories: [],
		});
		expect(escaped).toContain("C:/it''s here/app-icon.ico,0");
	});
});

describe("shortcutDirectories", () => {
	it("covers taskbar pins, both desktops and both start menus", () => {
		expect(
			shortcutDirectories({
				APPDATA: "C:/Users/me/AppData/Roaming",
				USERPROFILE: "C:/Users/me",
				PUBLIC: "C:/Users/Public",
				ProgramData: "C:/ProgramData",
			}),
		).toEqual([
			{
				path: join(
					"C:/Users/me/AppData/Roaming",
					"Microsoft",
					"Internet Explorer",
					"Quick Launch",
					"User Pinned",
					"TaskBar",
				),
			},
			{ path: join("C:/Users/me", "Desktop") },
			{ path: join("C:/Users/Public", "Desktop") },
			{
				path: join("C:/Users/me/AppData/Roaming", "Microsoft", "Windows", "Start Menu", "Programs"),
				recursive: true,
			},
			{
				path: join("C:/ProgramData", "Microsoft", "Windows", "Start Menu", "Programs"),
				recursive: true,
			},
		]);
	});

	it("omits directories the environment does not expose", () => {
		expect(shortcutDirectories({})).toEqual([]);
	});
});

describe("syncWindowsShortcutIcons", () => {
	it("copies the selected icon, rewrites shortcuts and refreshes the cache", async () => {
		const runs: string[] = [];
		const copied: Array<[string, string]> = [];
		let refreshed = 0;

		const result = await syncWindowsShortcutIcons({
			iconId: "coding",
			iconSourcePath: "C:/app/resources/build/icons/pixel/coding.ico",
			userDataDir: "C:/tmp/astravia-user-data",
			appExecutables: ["Astravia.exe"],
			directories: [{ path: "C:/pin" }],
			run: async (script) => {
				runs.push(script);
				return "2\n";
			},
			copyIcon: async (from, to) => void copied.push([from, to]),
			readIcon: async () => Buffer.from("same-icon"),
			refreshIconCache: async () => {
				refreshed += 1;
			},
			log: () => {},
		});

		// 图标落到稳定路径（不是版本目录），快捷方式才有长期有效的指向；文件名带 id，
		// 换图标时 IconLocation 真的会变。
		expect(copied).toEqual([
			["C:/app/resources/build/icons/pixel/coding.ico", join("C:/tmp/astravia-user-data", "app-icon-coding.ico")],
		]);
		expect(runs).toHaveLength(1);
		expect(runs[0]).toContain(`${join("C:/tmp/astravia-user-data", "app-icon-coding.ico")},0`);
		expect(refreshed).toBe(1);
		expect(result.changed).toBe(2);
	});

	it("does not refresh the icon cache when nothing was rewritten", async () => {
		let refreshed = 0;
		const result = await syncWindowsShortcutIcons({
			iconId: "sleep",
			iconSourcePath: "C:/app/resources/build/icons/pixel/sleep.ico",
			userDataDir: "C:/tmp/astravia-user-data",
			appExecutables: ["Astravia.exe"],
			directories: [],
			run: async () => "0\n",
			// 落盘前后字节一致：没改写快捷方式、图也没变，就不必刷缓存。
			copyIcon: async () => {},
			readIcon: async () => Buffer.from("same-icon"),
			refreshIconCache: async () => {
				refreshed += 1;
			},
			log: () => {},
		});

		expect(refreshed).toBe(0);
		expect(result.changed).toBe(0);
	});

	// 回归：开发壳里没有指向 electron.exe 的快捷方式，`changed` 永远是 0；若刷缓存只看
	// `changed`，图标内容变了也不会重读，任务栏会一直停在旧图标上。
	it("refreshes the icon cache when only the icon content changed", async () => {
		let refreshed = 0;
		let read = 0;
		await syncWindowsShortcutIcons({
			iconId: "coding",
			iconSourcePath: "C:/app/resources/build/icons/pixel/coding.ico",
			userDataDir: "C:/tmp/astravia-user-data",
			appExecutables: ["electron.exe"],
			directories: [],
			run: async () => "0\n",
			copyIcon: async () => {},
			readIcon: async () => {
				read += 1;
				return Buffer.from(read === 1 ? "old-icon" : "new-icon");
			},
			refreshIconCache: async () => {
				refreshed += 1;
			},
			log: () => {},
		});

		expect(refreshed).toBe(1);
	});
});
