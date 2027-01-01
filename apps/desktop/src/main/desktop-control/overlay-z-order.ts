import { type ChildProcess, spawn } from "node:child_process";

/**
 * Windows 浮层不会简单使用 alwaysOnTop：那样会把虚拟光标/标注画到用户当前正在使用的任何窗口上。
 * 这里常驻一个很小的 PowerShell 助手，用 SetWindowPos 把浮层插到目标窗口之后（即紧贴目标窗口上方、
 * 但低于用户当前前台窗口），这样目标在后台时不会盖住用户界面，切到目标时又能看到光标。
 */
interface OverlayWindowLike {
	isDestroyed(): boolean;
	getNativeWindowHandle(): Buffer;
}

const Z_ORDER_SCRIPT = [
	'Add-Type -TypeDefinition @"',
	"using System; using System.Runtime.InteropServices;",
	"public static class AstraviaOverlayZOrder {",
	'  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);',
	'  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);',
	"}",
	'"@',
	"while ($true) {",
	"  $line = [Console]::In.ReadLine()",
	"  if ($null -eq $line) { break }",
	"  $parts = $line.Split('|')",
	"  if ($parts.Length -ne 2) { continue }",
	"  try {",
	"    $h = [IntPtr][long]$parts[0]",
	"    $o = [IntPtr][long]$parts[1]",
	"    if ([AstraviaOverlayZOrder]::IsWindow($h) -and [AstraviaOverlayZOrder]::IsWindow($o)) {",
	"      $flags = [uint32](0x0001 -bor 0x0002 -bor 0x0010 -bor 0x0200 -bor 0x0040)",
	"      [void][AstraviaOverlayZOrder]::SetWindowPos($h, $o, 0, 0, 0, 0, $flags)",
	"    }",
	"  } catch { }",
	"}",
].join("\n");

let helper: ChildProcess | null = null;

export function parseWindowHandle(value: string | null | undefined): bigint | null {
	if (typeof value !== "string" && typeof value !== "number") return null;
	const trimmed = String(value).trim();
	if (!trimmed) return null;
	try {
		const parsed = BigInt(trimmed);
		return parsed > 0n ? parsed : null;
	} catch {
		return null;
	}
}

export function overlayHandleOf(window: OverlayWindowLike): bigint | null {
	try {
		const buffer = window.getNativeWindowHandle();
		if (!buffer || buffer.length === 0) return null;
		if (buffer.length >= 8) return buffer.readBigUInt64LE(0);
		return BigInt(buffer.readUInt32LE(0));
	} catch {
		return null;
	}
}

function ensureHelper(): ChildProcess | null {
	if (process.platform !== "win32") return null;
	if (helper && helper.exitCode === null && !helper.killed) return helper;
	try {
		const child = spawn(
			"powershell.exe",
			["-NoLogo", "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", Z_ORDER_SCRIPT],
			{ windowsHide: true, stdio: ["pipe", "ignore", "ignore"] },
		);
		helper = child;
		child.on("exit", () => {
			if (helper === child) helper = null;
		});
		child.on("error", () => {
			if (helper === child) helper = null;
		});
		child.stdin.on("error", () => undefined);
	} catch {
		helper = null;
	}
	return helper;
}

/** 把浮层窗口插到 ownerHwnd 之后（不激活、不改变大小位置）；失败静默忽略，不影响主流程。 */
export function applyOverlayZOrder(window: OverlayWindowLike, ownerHwnd: string | null | undefined): void {
	if (process.platform !== "win32") return;
	if (window.isDestroyed()) return;
	const owner = parseWindowHandle(ownerHwnd);
	const overlay = overlayHandleOf(window);
	if (owner === null || overlay === null) return;
	const processHandle = ensureHelper();
	if (!processHandle?.stdin) return;
	try {
		processHandle.stdin.write(`${overlay.toString()}|${owner.toString()}\n`);
	} catch {
		// 助手正在重启时忽略本次层级调整，下一次动作会重试。
	}
}

export function disposeOverlayZOrder(): void {
	const current = helper;
	helper = null;
	if (!current) return;
	try {
		current.stdin?.end();
		current.kill();
	} catch {
		// 已退出。
	}
}
