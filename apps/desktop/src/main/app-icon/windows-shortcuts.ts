/**
 * Windows：让任务栏固定项 / 桌面快捷方式的图标跟随「设置 → 外观 → 应用图标」。
 *
 * 为什么需要单独一层：
 * - 运行中窗口的按钮图标由 `BrowserWindow.setIcon` 决定，换图标立刻生效；
 * - 但**固定到任务栏**的按钮与桌面快捷方式读的是快捷方式自己的 `IconLocation`，
 *   它只接受 .ico/.exe/.dll，且不会随 setIcon 变化；
 * - exe 内嵌图标在签名之后不能再改（会作废 Authenticode 签名），所以只能把选中图标
 *   落成一份稳定的 .ico，再改写快捷方式指向它。
 *
 * 因此换图标时做三件事：把 `<id>.ico` 复制到用户数据目录、改写指向本应用的快捷方式、
 * 通知资源管理器刷新图标缓存。
 */

import { execFile } from "node:child_process";
import { copyFile, mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * 快捷方式图标指向的稳定路径。
 *
 * 文件名带图标 id 是必需的，不是美化：改写脚本以「IconLocation 字符串是否变化」判断要不要
 * 重写并刷新缓存。一直用同一个文件名时，换图标后 IconLocation 完全一样，脚本会当成
 * 已经同步而跳过，Windows 继续用缓存里的旧位图——表现就是「切了但没变」。
 *
 * 路径本身仍然在 userData 下、不随应用版本变化，旧快捷方式不会指向消失的目录。
 */
export function stableAppIconPath(userDataDir: string, iconId: string): string {
	return join(userDataDir, `app-icon-${iconId}.ico`);
}

function psQuote(value: string): string {
	return `'${value.replaceAll("'", "''")}'`;
}

export type ShortcutDirectory = {
	path: string;
	/**
	 * 是否递归扫描子目录。
	 *
	 * 只有开始菜单需要：安装器把快捷方式建在 `{group}\Astravia\` 子目录里。
	 * 桌面不能递归——用户桌面上可能有任意大的目录，递归扫 .lnk 会被它们拖住
	 * （本机实测：把桌面也算进递归，整个脚本从 1.5 秒涨到 4.7 秒）。
	 */
	recursive?: boolean;
};

/**
 * 改写快捷方式的 IconLocation。
 *
 * 只处理目标指向本应用 exe 的快捷方式：同目录下别的应用快捷方式不能被动到。
 * 用 PowerShell 的 WScript.Shell 读写 .lnk —— .lnk 是二进制复合文档，手写解析得不偿失。
 */
export function buildShortcutRewriteScript({
	iconPath,
	appExecutables,
	directories,
}: {
	iconPath: string;
	appExecutables: string[];
	directories: ShortcutDirectory[];
}): string {
	const exeList = appExecutables.map(psQuote).join(", ");
	const dirList = directories
		.filter((directory) => !directory.recursive)
		.map((directory) => psQuote(directory.path))
		.join(", ");
	const deepDirList = directories
		.filter((directory) => directory.recursive)
		.map((directory) => psQuote(directory.path))
		.join(", ");
	return [
		"$ErrorActionPreference = 'Stop'",
		`$icon = ${psQuote(`${iconPath},0`)}`,
		`$targets = @(${exeList})`,
		`$dirs = @(${dirList})`,
		`$deepDirs = @(${deepDirList})`,
		"$shell = New-Object -ComObject WScript.Shell",
		"$files = @()",
		"foreach ($dir in $dirs) {",
		"  if (Test-Path -LiteralPath $dir) { $files += Get-ChildItem -LiteralPath $dir -Filter '*.lnk' -File -ErrorAction SilentlyContinue }",
		"}",
		"foreach ($dir in $deepDirs) {",
		"  if (Test-Path -LiteralPath $dir) { $files += Get-ChildItem -LiteralPath $dir -Filter '*.lnk' -File -Recurse -ErrorAction SilentlyContinue }",
		"}",
		"$changed = 0",
		"foreach ($file in $files) {",
		// 逐个快捷方式兜错：某个 .lnk 只读或被占用时，不能让整轮改写停在那里。
		"  try {",
		"    $shortcut = $shell.CreateShortcut($file.FullName)",
		"    if (-not $shortcut.TargetPath) { continue }",
		"    $targetName = [System.IO.Path]::GetFileName($shortcut.TargetPath)",
		"    if ($targets -notcontains $targetName) { continue }",
		"    if ($shortcut.IconLocation -eq $icon) { continue }",
		"    $shortcut.IconLocation = $icon",
		"    $shortcut.Save()",
		"    $changed++",
		"  } catch { continue }",
		"}",
		"Write-Output $changed",
	].join("\n");
}

export type ShortcutSyncResult = { changed: number };

/**
 * 把选中图标落成稳定 `.ico`，并告诉调用方字节有没有变。
 *
 * 单独拆出来是因为「落盘」和「改写快捷方式」的时效要求不同：启动时任务栏按钮绑的就是
 * 这个路径，必须等它写好；而改写快捷方式要 spawn 一次 PowerShell，不该挡在启动路径上。
 */
export async function ensureStableAppIcon({
	iconId,
	iconSourcePath,
	userDataDir,
	copyIcon = copyFile,
	readIcon = readFile,
}: {
	iconId: string;
	iconSourcePath: string;
	userDataDir: string;
	copyIcon?: (from: string, to: string) => Promise<void>;
	readIcon?: (path: string) => Promise<Buffer>;
}): Promise<{ iconPath: string; iconChanged: boolean }> {
	const iconPath = stableAppIconPath(userDataDir, iconId);
	await mkdir(dirname(iconPath), { recursive: true });
	// 落盘前后的字节对比：缓存刷新不能只看「快捷方式改了几个」。
	// Windows 的任务栏图标缓存是按路径 + 内容记住的，路径没变、内容变了（换过一次又换回来、
	// 或开发壳里没有快捷方式可改）时，只有刷了缓存它才会重新读图。
	const previous = await readIcon(iconPath).catch(() => undefined);
	await copyIcon(iconSourcePath, iconPath);
	const current = await readIcon(iconPath).catch(() => undefined);
	const iconChanged = previous === undefined || current === undefined || !previous.equals(current);
	return { iconPath, iconChanged };
}

/**
 * 同步快捷方式图标。
 *
 * 失败只记日志：换图标不能因为某个快捷方式被占用而中断，用户下次切换会重试。
 */
export async function syncWindowsShortcutIcons({
	iconId,
	iconSourcePath,
	userDataDir,
	appExecutables,
	directories,
	refreshIconCache = defaultRefreshIconCache,
	run = defaultRunPowerShell,
	copyIcon = copyFile,
	readIcon = readFile,
	log = console.log,
	forceRefreshCache = false,
}: {
	/** 当前选中的图标 id：决定稳定文件的文件名，换一个 id 就是换一个路径。 */
	iconId: string;
	iconSourcePath: string;
	userDataDir: string;
	appExecutables: string[];
	directories: ShortcutDirectory[];
	refreshIconCache?: () => Promise<void>;
	run?: (script: string) => Promise<string>;
	copyIcon?: (from: string, to: string) => Promise<void>;
	/** 读稳定图标现有内容，用来判断要不要刷缓存；测试可注入。 */
	readIcon?: (path: string) => Promise<Buffer>;
	/**
	 * 不看内容、一律刷缓存。
	 *
	 * 用户主动换图标时用这个：Windows 的图标缓存按「路径 + 索引 + 尺寸」记住渲染结果，
	 * 同一份字节也能对应一张早就过期的位图（旧版本留下的），只看「内容有没变」会漏掉这种情况。
	 * 应用启动时不用——每次启动都刷一遍没有收益。
	 */
	forceRefreshCache?: boolean;
	log?: (message: string) => void;
}): Promise<ShortcutSyncResult> {
	const { iconPath, iconChanged } = await ensureStableAppIcon({
		iconId,
		iconSourcePath,
		userDataDir,
		copyIcon,
		readIcon,
	});
	const shouldRefreshCache = forceRefreshCache || iconChanged;

	const script = buildShortcutRewriteScript({ iconPath, appExecutables, directories });
	const output = await run(script);
	const changed = Number.parseInt(output.trim().split(/\r?\n/).at(-1) ?? "0", 10);
	if ((Number.isFinite(changed) && changed > 0) || shouldRefreshCache) {
		// 不刷就一直用旧的图标位图：快捷方式改了是其中一种原因，不是唯一一种。
		await refreshIconCache();
	}
	log(
		`[app-icon] windows shortcuts updated (${Number.isFinite(changed) ? changed : 0}, icon ${iconChanged ? "changed" : "unchanged"}, cache ${shouldRefreshCache ? "refreshed" : "kept"}) → ${iconPath}`,
	);
	return { changed: Number.isFinite(changed) ? changed : 0 };
}

async function defaultRunPowerShell(script: string): Promise<string> {
	const { stdout } = await execFileAsync(
		"powershell.exe",
		["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
		{ windowsHide: true, timeout: 15_000 },
	);
	return stdout;
}

async function defaultRefreshIconCache(): Promise<void> {
	try {
		await execFileAsync("ie4uinit.exe", ["-show"], { windowsHide: true, timeout: 10_000 });
	} catch {
		// 缓存刷新失败不影响正确性：下次登录或手动刷新即可看到新图标。
	}
}

/**
 * 需要处理的快捷方式目录：任务栏固定项、当前用户/公共桌面、当前用户/全部用户的开始菜单。
 *
 * 开始菜单必须算进来：安装器把快捷方式建在 `{group}\Astravia\Astravia.lnk`（子目录），
 * 从开始菜单启动、再固定到任务栏/桌面时系统拷的是这份 .lnk，漏掉它就会出现
 * 「设置了图标，但从开始菜单固定的那个还是出厂图」。因此只有开始菜单需要递归。
 */
export function shortcutDirectories(env: NodeJS.ProcessEnv = process.env): ShortcutDirectory[] {
	const directories: ShortcutDirectory[] = [];
	const appData = env.APPDATA;
	if (appData)
		directories.push({
			path: join(appData, "Microsoft", "Internet Explorer", "Quick Launch", "User Pinned", "TaskBar"),
		});
	const userProfile = env.USERPROFILE;
	if (userProfile) directories.push({ path: join(userProfile, "Desktop") });
	if (env.PUBLIC) directories.push({ path: join(env.PUBLIC, "Desktop") });
	if (appData)
		directories.push({ path: join(appData, "Microsoft", "Windows", "Start Menu", "Programs"), recursive: true });
	if (env.ProgramData)
		directories.push({
			path: join(env.ProgramData, "Microsoft", "Windows", "Start Menu", "Programs"),
			recursive: true,
		});
	return directories;
}
