/**
 * Windows 跨应用桌面操控脚本（Windows PowerShell 5.1 + .NET UIAutomationClient / SendInput）。
 *
 * 调用约定：脚本通过 `-File` 启动，请求 JSON 从标准输入读取，结果 JSON 写入标准输出。
 * 脚本本身是固定常量，用户输入只出现在标准输入 JSON 中，不拼接进脚本或命令行。
 * 支持 mode：elements（前台窗口可交互元素树）、screenshot（前台窗口截图）、
 * act（合成点击/输入/按键/滚动/拖拽）、launch（Start-Process 启动应用）。
 */
export const WINDOWS_DESKTOP_CONTROL_SCRIPT = `$ErrorActionPreference = 'Stop'

$utf8 = New-Object System.Text.UTF8Encoding($false)

function Write-Json {
  param($Value)
  $json = $Value | ConvertTo-Json -Compress -Depth 8
  $bytes = $utf8.GetBytes($json)
  $stream = [Console]::OpenStandardOutput()
  $stream.Write($bytes, 0, $bytes.Length)
  $stream.Flush()
}

function Fail {
  param([string]$Code, [string]$Message)
  Write-Json @{ ok = $false; error = $Code; message = $Message }
  exit 0
}

$reader = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), $utf8)
$rawRequest = $reader.ReadToEnd()
if (-not $rawRequest) { Fail 'bad-request' 'empty request' }
try {
  $request = $rawRequest | ConvertFrom-Json
} catch {
  Fail 'bad-request' 'invalid JSON request'
}
if (-not $request -or -not $request.mode) { Fail 'bad-request' 'missing request mode' }

if ($request.mode -eq 'launch') {
  $launchName = [string]$request.name
  if (-not $launchName) { Fail 'invalid_request' 'missing application name' }
  function Normalize-AppName([string]$value) {
    if (-not $value) { return '' }
    return (($value -replace '[\\s\\-_,，。·&]+', '').ToLowerInvariant())
  }
  function Find-RunningAppMatch([string]$wanted) {
    if (-not $wanted) { return $null }
    $candidates = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }
    $matches = New-Object System.Collections.ArrayList
    foreach ($candidate in $candidates) {
      $norm = Normalize-AppName $candidate.ProcessName
      $titleNorm = Normalize-AppName ([string]$candidate.MainWindowTitle)
      if (-not $norm -and -not $titleNorm) { continue }
      $score = $null
      if ($norm -and ($norm -eq $wanted -or ($wanted.Length -ge 2 -and ($norm.Contains($wanted) -or $wanted.Contains($norm))))) {
        $score = if ($norm -eq $wanted) { 0 } else { 1 }
      }
      if ($null -eq $score -and $titleNorm -and $wanted.Length -ge 2 -and ($titleNorm.Contains($wanted) -or $wanted.Contains($titleNorm))) {
        $score = if ($titleNorm -eq $wanted) { 0 } else { 1 }
      }
      if ($null -eq $score) { continue }
      $area = [int64]0
      try {
        $rect = New-Object AstraviaLaunchRect
        if ([AstraviaLaunchNative]::GetWindowRect([IntPtr]$candidate.MainWindowHandle, [ref]$rect)) {
          $w = $rect.Right - $rect.Left
          $h = $rect.Bottom - $rect.Top
          if ($w -gt 0 -and $h -gt 0 -and $w -lt 10000 -and $h -lt 10000) { $area = [int64]$w * [int64]$h }
        }
      } catch { }
      [void]$matches.Add([pscustomobject]@{ Proc = $candidate; Score = [int]$score; Area = $area })
    }
    if ($matches.Count -eq 0) { return $null }
    # 同一应用可能有主窗口 + 登录/弹窗：优先名字精确匹配，再选面积最大的窗口。
    return ($matches | Sort-Object @{ Expression = { $_.Score }; Ascending = $true }, @{ Expression = { $_.Area }; Ascending = $false } | Select-Object -First 1).Proc
  }
  Add-Type @"
using System;
using System.Runtime.InteropServices;
public struct AstraviaLaunchRect {
  public int Left;
  public int Top;
  public int Right;
  public int Bottom;
}

public static class AstraviaLaunchNative {
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out AstraviaLaunchRect rect);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
}
"@ -ErrorAction SilentlyContinue
  $previousForeground = [AstraviaLaunchNative]::GetForegroundWindow()
  function Restore-PreviousFocus {
    param([int]$TargetPid = 0)
    if (-not $previousForeground -or $previousForeground -eq [IntPtr]::Zero) { return }
    try {
      $current = [AstraviaLaunchNative]::GetForegroundWindow()
      if ($current -eq [IntPtr]::Zero -or $current -eq $previousForeground) { return }
      # 如果用户已经切到自己的工作窗口，不把焦点从用户手里抢回旧窗口。
      if ($TargetPid -gt 0) {
        [uint32]$currentPid = 0
        [void][AstraviaLaunchNative]::GetWindowThreadProcessId($current, [ref]$currentPid)
        if ([int]$currentPid -ne $TargetPid) { return }
      }
      if ($current -ne $previousForeground) {
        $restored = [AstraviaLaunchNative]::SetForegroundWindow($previousForeground)
        if (-not $restored) {
          try { [AstraviaLaunchNative]::SwitchToThisWindow($previousForeground, $false) } catch { }
        }
        [uint32]$prevPid = 0
        [void][AstraviaLaunchNative]::GetWindowThreadProcessId($previousForeground, [ref]$prevPid)
        if ($prevPid -gt 0) {
          try {
            $shell = New-Object -ComObject WScript.Shell
            [void]$shell.AppActivate([int]$prevPid)
          } catch { }
        }
      }
    } catch { }
  }
  function Get-WindowPayload([object]$proc) {
    if (-not $proc) { return $null }
    $handle = [IntPtr]$proc.MainWindowHandle
    if ($handle -eq [IntPtr]::Zero) { return $null }
    return @{ hwnd = [string]$handle; pid = [int]$proc.Id }
  }
  function Send-WindowBehind([IntPtr]$handle) {
    if ($handle -eq [IntPtr]::Zero) { return }
    try {
      # HWND_BOTTOM + NOACTIVATE：目标窗口只在后台，不盖在用户正在工作的窗口上。
      $flags = [uint32](0x0001 -bor 0x0002 -bor 0x0010 -bor 0x0200)
      [void][AstraviaLaunchNative]::SetWindowPos($handle, [IntPtr]1, 0, 0, 0, 0, $flags)
    } catch { }
  }
  function Activate-RunningApp([object]$proc) {
    if (-not $proc) { return }
    $handle = [IntPtr]$proc.MainWindowHandle
    if ($handle -ne [IntPtr]::Zero -and [AstraviaLaunchNative]::IsIconic($handle)) {
      # SW_SHOWNOACTIVATE：恢复最小化窗口时不激活、不抢用户焦点。
      try { [void][AstraviaLaunchNative]::ShowWindow($handle, 4) } catch { }
    }
    if ($handle -ne [IntPtr]::Zero) { Send-WindowBehind $handle }
    # 保留用户当前正在使用的窗口焦点；目标应用在后台由 PostMessage/PrintWindow 操控。
    Restore-PreviousFocus -TargetPid ([int]$proc.Id)
  }
  function Wait-AndActivate([string]$wantedName, [int]$timeoutMs = 3000) {
    $deadline = (Get-Date).AddMilliseconds($timeoutMs)
    do {
      $proc = Find-RunningAppMatch $wantedName
      if ($proc) {
        Activate-RunningApp $proc
        return $proc
      }
      Start-Sleep -Milliseconds 50
    } while ((Get-Date) -lt $deadline)
    return $null
  }
  $wanted = Normalize-AppName $launchName
  # 已有实例时在后台绑定窗口，不激活、不抢用户当前工作窗口焦点。
  $existing = Find-RunningAppMatch $wanted
  if ($existing) {
    Activate-RunningApp $existing
    Write-Json @{ ok = $true; resolved = [string]$existing.ProcessName; window = (Get-WindowPayload $existing) }
    exit 0
  }
  # 先按可执行文件 / 路径 / 协议 URI 直接启动；以最小化启动避免覆盖用户正在使用的窗口，随后不激活恢复并压到后台。
  try {
    $started = Start-Process -FilePath $launchName -PassThru -WindowStyle Minimized
    $startedPid = if ($started) { [int]$started.Id } else { 0 }
    # 新启动应用可能短暂获得焦点；立即还原到用户原来的窗口并继续后台绑定。
    Restore-PreviousFocus -TargetPid $startedPid
    $launched = Wait-AndActivate $wanted 3000
    Start-Sleep -Milliseconds 80
    Restore-PreviousFocus
    if ($launched) {
      Send-WindowBehind ([IntPtr]$launched.MainWindowHandle)
      Restore-PreviousFocus -TargetPid ([int]$launched.Id)
    }
    Write-Json @{ ok = $true; resolved = $launchName; window = (Get-WindowPayload $launched) }
    exit 0
  } catch {
    $directError = $_.Exception.Message
  }
  # 再按 Windows 当前安装的应用动态解析名称：开始菜单快捷方式 + AppID（Get-StartApps）。
  if ($wanted) {
    $found = New-Object System.Collections.ArrayList
    function Add-Candidate([int]$score, [string]$source, [string]$target, [string]$display) {
      [void]$found.Add([pscustomobject]@{ Score = $score; Source = $source; Target = $target; Display = $display })
    }
    $startDirs = @([Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('CommonPrograms')) |
      Where-Object { $_ -and (Test-Path $_) } | Select-Object -Unique
    foreach ($dir in $startDirs) {
      Get-ChildItem -Path $dir -Filter '*.lnk' -Recurse -ErrorAction SilentlyContinue | ForEach-Object {
        $norm = Normalize-AppName $_.BaseName
        if (-not $norm) { return }
        if ($norm -eq $wanted) { Add-Candidate 0 'shortcut' $_.FullName $_.BaseName }
        elseif ($wanted.Length -ge 2 -and ($norm.Contains($wanted) -or $wanted.Contains($norm))) { Add-Candidate 1 'shortcut' $_.FullName $_.BaseName }
      }
    }
    try {
      Get-StartApps -ErrorAction SilentlyContinue | ForEach-Object {
        $appName = [string]$_.Name
        $appId = [string]$_.AppID
        $normName = Normalize-AppName $appName
        $normId = Normalize-AppName $appId
        if ($normName -eq $wanted) { Add-Candidate 0 'app' $appId $appName }
        elseif ($wanted.Length -ge 3 -and $normId -and $normId.Contains($wanted)) { Add-Candidate 1 'app' $appId $appName }
        elseif ($wanted.Length -ge 2 -and $normName -and ($normName.Contains($wanted) -or $wanted.Contains($normName))) { Add-Candidate 1 'app' $appId $appName }
      }
    } catch { }
    $best = $found | Sort-Object Score, Display | Select-Object -First 1
    if ($best) {
      try {
        if ($best.Source -eq 'shortcut') {
          Start-Process -FilePath $best.Target -WindowStyle Minimized | Out-Null
        } else {
          Start-Process -FilePath 'explorer.exe' -ArgumentList ('shell:AppsFolder\\' + $best.Target) | Out-Null
        }
        Restore-PreviousFocus
        $launched = Wait-AndActivate $wanted 3500
        if ($launched) { Send-WindowBehind ([IntPtr]$launched.MainWindowHandle) }
        Restore-PreviousFocus
        Write-Json @{ ok = $true; resolved = $best.Display; window = (Get-WindowPayload $launched) }
        exit 0
      } catch {
        Fail 'launch-failed' $_.Exception.Message
      }
    }
  }
  Fail 'launch-failed' $directError
  exit 0
}

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public struct AstraviaNativeRect {
  public int Left;
  public int Top;
  public int Right;
  public int Bottom;
}

public struct AstraviaNativePoint {
  public int X;
  public int Y;
}

public static class AstraviaWindowsNative {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hwnd, IntPtr hdcBlt, uint flags);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out AstraviaNativeRect rect);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int index);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] private static extern IntPtr SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out AstraviaNativeRect value, int size);
  [DllImport("user32.dll")] private static extern IntPtr ChildWindowFromPointEx(IntPtr hwndParent, AstraviaNativePoint point, uint flags);
  [DllImport("user32.dll")] private static extern bool ScreenToClient(IntPtr hwnd, ref AstraviaNativePoint point);
  [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam);

  private static IntPtr MakeLParam(int x, int y) {
    return new IntPtr(((y & 0xffff) << 16) | (x & 0xffff));
  }

  /** Resolve a child control strictly inside the observed target window; never another app on top. */
  private static IntPtr TargetAt(int screenX, int screenY, IntPtr expectedRoot) {
    if (expectedRoot == IntPtr.Zero) return IntPtr.Zero;
    IntPtr current = expectedRoot;
    for (int depth = 0; depth < 8; depth++) {
      AstraviaNativePoint point;
      point.X = screenX;
      point.Y = screenY;
      if (!ScreenToClient(current, ref point)) break;
      IntPtr child = ChildWindowFromPointEx(current, point, 0x0001 | 0x0002 | 0x0004);
      if (child == IntPtr.Zero || child == current) break;
      current = child;
    }
    return current;
  }

  /** Background mouse click: posts window messages so the real OS cursor never moves. */
  public static bool PostMouseClick(int screenX, int screenY, bool doubleClick, IntPtr expectedRoot) {
    IntPtr hwnd = TargetAt(screenX, screenY, expectedRoot);
    if (hwnd == IntPtr.Zero) return false;
    AstraviaNativePoint point;
    point.X = screenX;
    point.Y = screenY;
    if (!ScreenToClient(hwnd, ref point)) return false;
    IntPtr lParam = MakeLParam(point.X, point.Y);
    PostMessage(hwnd, 0x0200, IntPtr.Zero, lParam);
    PostMessage(hwnd, 0x0201, new IntPtr(1), lParam);
    PostMessage(hwnd, 0x0202, IntPtr.Zero, lParam);
    if (doubleClick) {
      System.Threading.Thread.Sleep(60);
      PostMessage(hwnd, 0x0201, new IntPtr(1), lParam);
      PostMessage(hwnd, 0x0202, IntPtr.Zero, lParam);
    }
    return true;
  }

  public static bool PostMouseScroll(int screenX, int screenY, int dy, int dx, IntPtr expectedRoot) {
    IntPtr hwnd = TargetAt(screenX, screenY, expectedRoot);
    if (hwnd == IntPtr.Zero) return false;
    IntPtr lParam = MakeLParam(screenX, screenY);
    if (dy != 0) {
      IntPtr wParam = new IntPtr(unchecked((int)(((uint)(dy & 0xffff)) << 16)));
      PostMessage(hwnd, 0x020A, wParam, lParam);
    }
    if (dx != 0) {
      IntPtr wParam = new IntPtr(unchecked((int)(((uint)(dx & 0xffff)) << 16)));
      PostMessage(hwnd, 0x020E, wParam, lParam);
    }
    return true;
  }

  public static bool PostMouseDrag(int fromX, int fromY, int toX, int toY, IntPtr expectedRoot) {
    IntPtr hwnd = TargetAt(fromX, fromY, expectedRoot);
    if (hwnd == IntPtr.Zero) return false;
    AstraviaNativePoint from;
    from.X = fromX;
    from.Y = fromY;
    AstraviaNativePoint to;
    to.X = toX;
    to.Y = toY;
    if (!ScreenToClient(hwnd, ref from) || !ScreenToClient(hwnd, ref to)) return false;
    PostMessage(hwnd, 0x0200, IntPtr.Zero, MakeLParam(from.X, from.Y));
    PostMessage(hwnd, 0x0201, new IntPtr(1), MakeLParam(from.X, from.Y));
    for (int step = 1; step <= 12; step++) {
      int px = (int)Math.Round(from.X + (to.X - from.X) * (step / 12.0));
      int py = (int)Math.Round(from.Y + (to.Y - from.Y) * (step / 12.0));
      PostMessage(hwnd, 0x0200, new IntPtr(1), MakeLParam(px, py));
      System.Threading.Thread.Sleep(8);
    }
    PostMessage(hwnd, 0x0202, IntPtr.Zero, MakeLParam(to.X, to.Y));
    return true;
  }

  public static bool CloseWindow(IntPtr hwnd) {
    if (hwnd == IntPtr.Zero) return false;
    return PostMessage(hwnd, 0x0010, IntPtr.Zero, IntPtr.Zero);
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct AstraviaGuiThreadInfo {
    public int cbSize;
    public uint flags;
    public IntPtr hwndActive;
    public IntPtr hwndFocus;
    public IntPtr hwndCapture;
    public IntPtr hwndMenuOwner;
    public IntPtr hwndMoveSize;
    public IntPtr hwndCaret;
    public AstraviaNativeRect rcCaret;
  }

  [DllImport("user32.dll")] private static extern bool GetGUIThreadInfo(uint idThread, ref AstraviaGuiThreadInfo gui);

  public static IntPtr GetFocusedWindow(IntPtr root) {
    if (root == IntPtr.Zero) return IntPtr.Zero;
    try {
      uint pid = 0;
      uint tid = GetWindowThreadProcessId(root, out pid);
      if (tid == 0) return IntPtr.Zero;
      AstraviaGuiThreadInfo info = new AstraviaGuiThreadInfo();
      info.cbSize = Marshal.SizeOf(typeof(AstraviaGuiThreadInfo));
      if (GetGUIThreadInfo(tid, ref info)) return info.hwndFocus;
    } catch (Exception) { }
    return IntPtr.Zero;
  }

  public static bool PostText(IntPtr hwnd, string text) {
    if (hwnd == IntPtr.Zero || string.IsNullOrEmpty(text)) return false;
    bool ok = false;
    for (int i = 0; i < text.Length; i++) {
      ok = PostMessage(hwnd, 0x0102, new IntPtr((int)text[i]), IntPtr.Zero) || ok;
    }
    return ok;
  }

  public static bool PostKey(IntPtr hwnd, int vk, int[] modifiers) {
    if (hwnd == IntPtr.Zero) return false;
    bool ok = false;
    if (modifiers != null) {
      foreach (int mod in modifiers) ok = PostMessage(hwnd, 0x0100, new IntPtr(mod), IntPtr.Zero) || ok;
    }
    ok = PostMessage(hwnd, 0x0100, new IntPtr(vk), IntPtr.Zero) || ok;
    ok = PostMessage(hwnd, 0x0101, new IntPtr(vk), new IntPtr(unchecked((int)(1u << 30)) | (1 << 31))) || ok;
    if (modifiers != null) {
      for (int i = modifiers.Length - 1; i >= 0; i--) {
        ok = PostMessage(hwnd, 0x0101, new IntPtr(modifiers[i]), new IntPtr(unchecked((int)(1u << 30)) | (1 << 31))) || ok;
      }
    }
    return ok;
  }

  public static void EnableDpiAwareness() {
    try {
      if (SetProcessDpiAwarenessContext(new IntPtr(-4)) != IntPtr.Zero) return;
    } catch (Exception) { }
    try { SetProcessDPIAware(); } catch (Exception) { }
  }

  public static bool TryGetWindowBounds(IntPtr hwnd, out AstraviaNativeRect rect) {
    try {
      if (DwmGetWindowAttribute(hwnd, 9, out rect, Marshal.SizeOf(typeof(AstraviaNativeRect))) == 0
          && rect.Right > rect.Left && rect.Bottom > rect.Top) {
        return true;
      }
    } catch (Exception) { }
    return GetWindowRect(hwnd, out rect);
  }
}

public static class AstraviaWindowsInput {
  [StructLayout(LayoutKind.Sequential)]
  private struct MOUSEINPUT {
    public int dx;
    public int dy;
    public uint mouseData;
    public uint dwFlags;
    public uint time;
    public IntPtr dwExtraInfo;
  }

  [StructLayout(LayoutKind.Sequential)]
  private struct KEYBDINPUT {
    public ushort wVk;
    public ushort wScan;
    public uint dwFlags;
    public uint time;
    public IntPtr dwExtraInfo;
  }

  [StructLayout(LayoutKind.Explicit)]
  private struct INPUTUNION {
    [FieldOffset(0)] public MOUSEINPUT mi;
    [FieldOffset(0)] public KEYBDINPUT ki;
  }

  [StructLayout(LayoutKind.Sequential)]
  private struct INPUT {
    public uint type;
    public INPUTUNION u;
  }

  [DllImport("user32.dll", SetLastError = true)]
  private static extern uint SendInput(uint count, INPUT[] inputs, int size);
  [DllImport("user32.dll")]
  private static extern int GetSystemMetrics(int index);

  private const uint INPUT_MOUSE = 0;
  private const uint INPUT_KEYBOARD = 1;
  private const uint MOUSEEVENTF_MOVE = 0x0001;
  private const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
  private const uint MOUSEEVENTF_LEFTUP = 0x0004;
  private const uint MOUSEEVENTF_WHEEL = 0x0800;
  private const uint MOUSEEVENTF_HWHEEL = 0x01000;
  private const uint MOUSEEVENTF_ABSOLUTE = 0x8000;
  private const uint MOUSEEVENTF_VIRTUALDESK = 0x4000;
  private const uint KEYEVENTF_KEYUP = 0x0002;
  private const uint KEYEVENTF_UNICODE = 0x0004;

  private static INPUT MouseInput(uint flags, int dx, int dy, int data) {
    INPUT input = new INPUT();
    input.type = INPUT_MOUSE;
    input.u.mi.dx = dx;
    input.u.mi.dy = dy;
    input.u.mi.mouseData = unchecked((uint)data);
    input.u.mi.dwFlags = flags;
    input.u.mi.time = 0;
    input.u.mi.dwExtraInfo = IntPtr.Zero;
    return input;
  }

  private static INPUT KeyInput(ushort vk, ushort scan, uint flags) {
    INPUT input = new INPUT();
    input.type = INPUT_KEYBOARD;
    input.u.ki.wVk = vk;
    input.u.ki.wScan = scan;
    input.u.ki.dwFlags = flags;
    input.u.ki.time = 0;
    input.u.ki.dwExtraInfo = IntPtr.Zero;
    return input;
  }

  private static void Send(INPUT[] inputs) {
    if (inputs == null || inputs.Length == 0) return;
    SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT)));
  }

  public static void MoveTo(int x, int y) {
    int vx = GetSystemMetrics(76);
    int vy = GetSystemMetrics(77);
    int vw = GetSystemMetrics(78);
    int vh = GetSystemMetrics(79);
    if (vw < 2) vw = 2;
    if (vh < 2) vh = 2;
    double nx = (x - vx) * 65535.0 / (vw - 1);
    double ny = (y - vy) * 65535.0 / (vh - 1);
    int ix = (int)Math.Round(nx);
    int iy = (int)Math.Round(ny);
    if (ix < 0) ix = 0;
    if (ix > 65535) ix = 65535;
    if (iy < 0) iy = 0;
    if (iy > 65535) iy = 65535;
    INPUT[] inputs = new INPUT[] {
      MouseInput(MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK, ix, iy, 0)
    };
    Send(inputs);
  }

  public static void LeftDown() {
    Send(new INPUT[] { MouseInput(MOUSEEVENTF_LEFTDOWN, 0, 0, 0) });
  }

  public static void LeftUp() {
    Send(new INPUT[] { MouseInput(MOUSEEVENTF_LEFTUP, 0, 0, 0) });
  }

  public static void ClickAt(int x, int y, bool doubleClick) {
    MoveTo(x, y);
    System.Threading.Thread.Sleep(15);
    LeftDown();
    LeftUp();
    if (doubleClick) {
      System.Threading.Thread.Sleep(60);
      LeftDown();
      LeftUp();
    }
  }

  public static void Wheel(int dy, int dx) {
    if (dy != 0) Send(new INPUT[] { MouseInput(MOUSEEVENTF_WHEEL, 0, 0, dy) });
    if (dx != 0) Send(new INPUT[] { MouseInput(MOUSEEVENTF_HWHEEL, 0, 0, dx) });
  }

  public static void KeyPress(ushort vk, ushort[] modifiers) {
    int modCount = modifiers == null ? 0 : modifiers.Length;
    INPUT[] down = new INPUT[modCount + 1];
    for (int i = 0; i < modCount; i++) {
      down[i] = KeyInput(modifiers[i], 0, 0);
    }
    down[modCount] = KeyInput(vk, 0, 0);
    Send(down);
    INPUT[] up = new INPUT[modCount + 1];
    up[0] = KeyInput(vk, 0, KEYEVENTF_KEYUP);
    for (int i = 0; i < modCount; i++) {
      up[i + 1] = KeyInput(modifiers[modCount - 1 - i], 0, KEYEVENTF_KEYUP);
    }
    Send(up);
  }

  public static void TypeText(string text) {
    if (string.IsNullOrEmpty(text)) return;
    int offset = 0;
    while (offset < text.Length) {
      int count = Math.Min(16, text.Length - offset);
      INPUT[] inputs = new INPUT[count * 2];
      for (int i = 0; i < count; i++) {
        ushort code = (ushort)text[offset + i];
        inputs[i * 2] = KeyInput(0, code, KEYEVENTF_UNICODE);
        inputs[i * 2 + 1] = KeyInput(0, code, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP);
      }
      Send(inputs);
      offset += count;
      System.Threading.Thread.Sleep(5);
    }
  }
}
"@

[void][AstraviaWindowsNative]::EnableDpiAwareness()

function Get-WindowContext([IntPtr]$hwnd) {
  if ($hwnd -eq [IntPtr]::Zero) { return @{ error = 'no-frontmost'; message = 'no target window' } }
  [uint32]$procId = 0
  [void][AstraviaWindowsNative]::GetWindowThreadProcessId($hwnd, [ref]$procId)
  if ($null -ne $request.excludePid) {
    if ([uint32]$request.excludePid -eq $procId) {
      return @{ error = 'self-capture'; message = 'target window belongs to the excluded process' }
    }
  }
  $rect = New-Object AstraviaNativeRect
  if (-not [AstraviaWindowsNative]::TryGetWindowBounds($hwnd, [ref]$rect)) {
    return @{ error = 'no-window'; message = 'target window bounds unavailable' }
  }
  $width = $rect.Right - $rect.Left
  $height = $rect.Bottom - $rect.Top
  if ($width -le 0 -or $height -le 0) {
    return @{ error = 'no-window'; message = 'target window has no size' }
  }
  return @{
    hwnd = $hwnd
    pid = $procId
    left = $rect.Left
    top = $rect.Top
    right = $rect.Right
    bottom = $rect.Bottom
    width = $width
    height = $height
    foreground = ([AstraviaWindowsNative]::GetForegroundWindow() -eq $hwnd)
  }
}

function Get-TargetContext {
  $foreground = [AstraviaWindowsNative]::GetForegroundWindow()
  $expectedHwndText = ''
  if ($request.expectedHwnd) { $expectedHwndText = [string]$request.expectedHwnd }
  if ($expectedHwndText) {
    $expectedHwnd = [IntPtr]::Zero
    try { $expectedHwnd = [IntPtr][long]$expectedHwndText } catch { return @{ error = 'target-lost'; message = 'pinned target window handle is invalid' } }
    if ($expectedHwnd -eq [IntPtr]::Zero -or -not [AstraviaWindowsNative]::IsWindow($expectedHwnd)) {
      return @{ error = 'target-lost'; message = 'the pinned target window was closed' }
    }
    $target = Get-WindowContext $expectedHwnd
    if ($target.ContainsKey('error')) { return $target }
    if ($null -ne $request.expectedPid -and [uint32]$request.expectedPid -gt 0 -and $target.pid -ne [uint32]$request.expectedPid) {
      return @{ error = 'target-lost'; message = 'the pinned target window changed ownership' }
    }
    return $target
  }
  return Get-WindowContext $foreground
}

$ctx = Get-TargetContext
if ($ctx.ContainsKey('error')) { Fail $ctx.error $ctx.message }

if ($request.mode -eq 'screenshot') {
  Add-Type -AssemblyName System.Drawing
  try {
    $bitmap = New-Object System.Drawing.Bitmap($ctx.width, $ctx.height)
    try {
      if ($ctx.foreground) {
        $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
        try {
          $graphics.CopyFromScreen($ctx.left, $ctx.top, 0, 0, (New-Object System.Drawing.Size($ctx.width, $ctx.height)))
        } finally {
          $graphics.Dispose()
        }
      } else {
        $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
        $okPrint = $false
        try {
          $hdc = $graphics.GetHdc()
          try {
            $okPrint = [AstraviaWindowsNative]::PrintWindow([IntPtr]$ctx.hwnd, $hdc, 2)
          } finally {
            $graphics.ReleaseHdc($hdc)
          }
        } finally {
          $graphics.Dispose()
        }
        if (-not $okPrint) { Fail 'background-screenshot-failed' 'target window cannot be captured while in background' }
      }
      $memory = New-Object System.IO.MemoryStream
      try {
        $bitmap.Save($memory, [System.Drawing.Imaging.ImageFormat]::Png)
        $base64 = [Convert]::ToBase64String($memory.ToArray())
      } finally {
        $memory.Dispose()
      }
    } finally {
      $bitmap.Dispose()
    }
  } catch {
    Fail 'screenshot-failed' $_.Exception.Message
  }
  Write-Json @{
    ok = $true
    dataUrl = ('data:image/png;base64,' + $base64)
    window = @{ x = $ctx.left; y = $ctx.top; w = $ctx.width; h = $ctx.height; hwnd = [string]$ctx.hwnd; pid = [int]$ctx.pid }
  }
  exit 0
}

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

if ($request.mode -eq 'close') {
  $closeName = [string]$request.name
  if (-not $closeName) { Fail 'invalid_request' 'missing application name' }
  function Normalize-CloseName([string]$value) {
    if (-not $value) { return '' }
    return (($value -replace '[\\s\\-_,，。·&]+', '').ToLowerInvariant())
  }
  $wanted = Normalize-CloseName $closeName
  $targets = New-Object System.Collections.ArrayList
  foreach ($proc in (Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 })) {
    $norm = Normalize-CloseName $proc.ProcessName
    $titleNorm = Normalize-CloseName ([string]$proc.MainWindowTitle)
    $matched = $false
    if ($norm -and $wanted -and ($norm -eq $wanted -or ($wanted.Length -ge 2 -and ($norm.Contains($wanted) -or $wanted.Contains($norm))))) { $matched = $true }
    if (-not $matched -and $titleNorm -and $wanted.Length -ge 2 -and ($titleNorm.Contains($wanted) -or $wanted.Contains($titleNorm))) { $matched = $true }
    if ($matched) { [void]$targets.Add($proc) }
  }
  if ($targets.Count -eq 0) { Fail 'app-not-found' ('no open window matched: ' + $closeName) }
  $closed = 0
  foreach ($proc in $targets) {
    $hwnd = [IntPtr]$proc.MainWindowHandle
    $requested = $false
    try {
      $rootElement = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
      if ($null -ne $rootElement) {
        $pattern = $null
        if ($rootElement.TryGetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern, [ref]$pattern)) {
          $pattern.Close()
          $requested = $true
        }
      }
    } catch { }
    if (-not $requested) {
      try { [void][AstraviaWindowsNative]::CloseWindow($hwnd) } catch { }
    }
    $deadline = [DateTime]::UtcNow.AddMilliseconds(1500)
    while ([AstraviaWindowsNative]::IsWindow($hwnd) -and [DateTime]::UtcNow -lt $deadline) { Start-Sleep -Milliseconds 40 }
    if (-not [AstraviaWindowsNative]::IsWindow($hwnd)) {
      $closed += 1
    } else {
      try { [void][AstraviaWindowsNative]::CloseWindow($hwnd) } catch { }
      Start-Sleep -Milliseconds 150
      if (-not [AstraviaWindowsNative]::IsWindow($hwnd)) { $closed += 1 }
    }
  }
  if ($closed -le 0) { Fail 'close-failed' ('target refused to close: ' + $closeName) }
  Write-Json @{ ok = $true; closed = $true; count = $closed }
  exit 0
}

$script:InteractiveRoles = @{
  'ControlType.Button' = 'button'
  'ControlType.SplitButton' = 'button'
  'ControlType.Hyperlink' = 'link'
  'ControlType.Edit' = 'textbox'
  'ControlType.CheckBox' = 'checkbox'
  'ControlType.RadioButton' = 'radio'
  'ControlType.ComboBox' = 'combobox'
  'ControlType.ListItem' = 'listitem'
  'ControlType.MenuItem' = 'menuitem'
  'ControlType.TabItem' = 'tab'
  'ControlType.Slider' = 'slider'
  'ControlType.Spinner' = 'spinner'
  'ControlType.TreeItem' = 'treeitem'
  'ControlType.DataItem' = 'dataitem'
  'ControlType.Text' = 'text'
  'ControlType.Image' = 'image'
}
$script:ReadableRoles = @{ 'text' = $true; 'image' = $true }
$script:ReadableCount = 0

function Clamp-Grid {
  param([double]$Value)
  if ($Value -lt 0) { return 0 }
  if ($Value -gt 1000) { return 1000 }
  return [int][Math]::Round($Value)
}

function Collect-WindowElements {
  param($Root, $Context)
  $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
  $stack = New-Object System.Collections.Stack
  $stack.Push($Root)
  $results = New-Object System.Collections.ArrayList
  $visited = 0
  $deadline = [DateTime]::UtcNow.AddSeconds(6)
  while ($stack.Count -gt 0) {
    if ($results.Count -ge 360) { break }
    $visited++
    if ($visited -gt 7000 -or [DateTime]::UtcNow -gt $deadline) { break }
    $element = $stack.Pop()
    $controlTypeName = $null
    $name = $null
    $enabled = $true
    $isOffscreen = $false
    $isPassword = $false
    $rect = $null
    try {
      $current = $element.Current
      $controlTypeName = $current.ControlType.ProgrammaticName
      $name = $current.Name
      $enabled = $current.IsEnabled
      $isOffscreen = $current.IsOffscreen
      $isPassword = $current.IsPassword
      $rect = $current.BoundingRectangle
    } catch {
      $controlTypeName = $null
    }
    if ($controlTypeName -and $rect -and -not $isOffscreen) {
      $role = $script:InteractiveRoles[$controlTypeName]
      if ($role -and $script:ReadableRoles.ContainsKey($role)) {
        if ($script:ReadableCount -ge 80) {
          $role = $null
        } else {
          $script:ReadableCount += 1
        }
      }
      if ($role) {
        $width = 0.0
        $height = 0.0
        $left = 0.0
        $top = 0.0
        $right = 0.0
        $bottom = 0.0
        try {
          if (-not $rect.IsEmpty) {
            $left = [double]$rect.Left
            $top = [double]$rect.Top
            $right = [double]$rect.Right
            $bottom = [double]$rect.Bottom
            $width = [double]$rect.Width
            $height = [double]$rect.Height
          }
        } catch {
          $width = 0.0
        }
        if ($width -gt 0 -and $height -gt 0) {
          if ($left -lt $Context.right -and $right -gt $Context.left -and $top -lt $Context.bottom -and $bottom -gt $Context.top) {
            $trimmedName = ''
            if ($name) { $trimmedName = ([string]$name).Trim() }
            if (-not $trimmedName) {
              try {
                $helpText = $element.Current.HelpText
                if ($helpText) { $trimmedName = ([string]$helpText).Trim() }
              } catch { }
            }
            $trimmedValue = ''
            if (-not $isPassword -and ($role -eq 'textbox' -or $role -eq 'combobox' -or $role -eq 'spinner')) {
              try {
                $pattern = $null
                if ($element.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pattern)) {
                  $rawValue = $pattern.Current.Value
                  if ($null -ne $rawValue) { $trimmedValue = ([string]$rawValue).Trim() }
                }
              } catch { }
            }
            $entry = [ordered]@{
              n = $results.Count
              role = $role
              disabled = (-not $enabled)
              x = (Clamp-Grid ((($left - $Context.left) / $Context.width) * 1000))
              y = (Clamp-Grid ((($top - $Context.top) / $Context.height) * 1000))
              w = (Clamp-Grid (($width / $Context.width) * 1000))
              h = (Clamp-Grid (($height / $Context.height) * 1000))
              screenLeft = $left
              screenTop = $top
              screenRight = $right
              screenBottom = $bottom
              automation = $element
            }
            if ($trimmedName) { $entry.name = $trimmedName }
            if ($trimmedValue) { $entry.value = $trimmedValue }
            [void]$results.Add($entry)
          }
        }
      }
    }
    $children = New-Object System.Collections.ArrayList
    try {
      $child = $walker.GetFirstChild($element)
      while ($null -ne $child) {
        [void]$children.Add($child)
        $child = $walker.GetNextSibling($child)
      }
    } catch { }
    for ($i = $children.Count - 1; $i -ge 0; $i--) {
      $stack.Push($children[$i])
    }
  }
  return $results
}

function Get-RootElement {
  param($Context)
  try {
    return [System.Windows.Automation.AutomationElement]::FromHandle($Context.hwnd)
  } catch {
    return $null
  }
}

if ($request.mode -eq 'elements') {
  $root = Get-RootElement $ctx
  if ($null -eq $root) { Fail 'no-window' 'cannot access foreground window' }
  $elements = @(Collect-WindowElements $root $ctx)
  $output = New-Object System.Collections.ArrayList
  foreach ($item in $elements) {
    $outItem = [ordered]@{
      n = $item.n
      role = $item.role
      disabled = $item.disabled
      x = $item.x
      y = $item.y
      w = $item.w
      h = $item.h
    }
    if ($item.Contains('name')) { $outItem.name = $item.name }
    if ($item.Contains('value')) { $outItem.value = $item.value }
    [void]$output.Add($outItem)
  }
  Write-Json @{
    ok = $true
    elements = $output.ToArray()
    window = @{ x = $ctx.left; y = $ctx.top; w = $ctx.width; h = $ctx.height; hwnd = [string]$ctx.hwnd; pid = [int]$ctx.pid }
  }
  exit 0
}

if ($request.mode -eq 'act') {
  $action = $request.action
  if (-not $action -or -not $action.type) { Fail 'invalid_request' 'missing action type' }
  $actionType = [string]$action.type
  $elements = @()
  if ($null -ne $action.element) {
    $root = Get-RootElement $ctx
    if ($null -ne $root) { $elements = @(Collect-WindowElements $root $ctx) }
  }

  function Resolve-Point {
    param($Point, [bool]$FallbackCenter)
    if ($null -eq $Point) {
      if ($FallbackCenter) {
        return @{
          x = [int][Math]::Round($ctx.left + ($ctx.width / 2.0))
          y = [int][Math]::Round($ctx.top + ($ctx.height / 2.0))
        }
      }
      return $null
    }
    return @{
      x = [int][Math]::Round($ctx.left + (([double]$Point.x / 1000.0) * $ctx.width))
      y = [int][Math]::Round($ctx.top + (([double]$Point.y / 1000.0) * $ctx.height))
    }
  }

  function Find-Element {
    param([int]$Index)
    foreach ($item in $elements) {
      if ([int]$item.n -eq $Index) { return $item }
    }
    return $null
  }

  function Resolve-ElementPoint {
    param([int]$Index)
    $item = Find-Element $Index
    if ($null -ne $item) {
      return @{
        x = [int][Math]::Round(($item.screenLeft + $item.screenRight) / 2.0)
        y = [int][Math]::Round(($item.screenTop + $item.screenBottom) / 2.0)
      }
    }
    return $null
  }

  function Invoke-ElementAction {
    param($Item, [string]$Mode)
    if ($null -eq $Item -or $null -eq $Item.automation) { return $false }
    $el = $Item.automation
    try {
      if ($Mode -eq 'focus') {
        $el.SetFocus()
        return $true
      }
      $pattern = $null
      if ($el.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) {
        $pattern.Invoke()
        return $true
      }
      if ($el.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$pattern)) {
        $pattern.Select()
        return $true
      }
      if ($el.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$pattern)) {
        $pattern.Toggle()
        return $true
      }
      if ($el.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$pattern)) {
        $pattern.Expand()
        return $true
      }
    } catch { }
    return $false
  }

  function Close-TargetWindow {
    $requested = $false
    try {
      $rootElement = Get-RootElement $ctx
      if ($null -ne $rootElement) {
        $windowPattern = $null
        if ($rootElement.TryGetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern, [ref]$windowPattern)) {
          $windowPattern.Close()
          $requested = $true
        }
      }
    } catch { }
    if (-not $requested) {
      try { [void][AstraviaWindowsNative]::CloseWindow([IntPtr]$ctx.hwnd) } catch { }
    }
    $deadline = [DateTime]::UtcNow.AddMilliseconds(1500)
    while ([AstraviaWindowsNative]::IsWindow([IntPtr]$ctx.hwnd) -and [DateTime]::UtcNow -lt $deadline) {
      Start-Sleep -Milliseconds 40
    }
    if ([AstraviaWindowsNative]::IsWindow([IntPtr]$ctx.hwnd)) {
      try { [void][AstraviaWindowsNative]::CloseWindow([IntPtr]$ctx.hwnd) } catch { }
      Start-Sleep -Milliseconds 150
    }
    return (-not [AstraviaWindowsNative]::IsWindow([IntPtr]$ctx.hwnd))
  }

  # 动作开始时重新确认目标仍在前台；用户中途切窗时自动退回后台输入，避免误操作。
  $liveForeground = [AstraviaWindowsNative]::GetForegroundWindow()
  $useForeground = [bool]$ctx.foreground -and ($liveForeground -eq [IntPtr]$ctx.hwnd)
  if ($actionType -eq 'click' -or $actionType -eq 'double') {
    $handled = $false
    if ($null -ne $action.element) {
      $item = Find-Element ([int]$action.element)
      if ($null -ne $item) {
        # 无论前台还是后台都先走 UIA 模式：按钮/菜单/复选框在后台也能被真正触发，不依赖会被现代应用忽略的 PostMessage。
        if ($actionType -eq 'click' -and (Invoke-ElementAction $item 'click')) {
          $handled = $true
        } else {
          $sx = [int][Math]::Round(($item.screenLeft + $item.screenRight) / 2.0)
          $sy = [int][Math]::Round(($item.screenTop + $item.screenBottom) / 2.0)
          if ($useForeground) {
            [AstraviaWindowsInput]::ClickAt($sx, $sy, ($actionType -eq 'double'))
          } elseif (-not [AstraviaWindowsNative]::PostMouseClick($sx, $sy, ($actionType -eq 'double'), [IntPtr]$ctx.hwnd)) {
            Fail 'act-blocked' 'target control is not reachable inside the observed window'
          }
          $handled = $true
        }
      }
    }
    if (-not $handled) {
      $target = Resolve-Point $action.point $false
      if ($null -eq $target) { Fail 'act-failed' 'no click target' }
      if ($useForeground) {
        [AstraviaWindowsInput]::ClickAt([int]$target.x, [int]$target.y, ($actionType -eq 'double'))
      } elseif (-not [AstraviaWindowsNative]::PostMouseClick([int]$target.x, [int]$target.y, ($actionType -eq 'double'), [IntPtr]$ctx.hwnd)) {
        Fail 'act-blocked' 'target control is not reachable inside the observed window'
      }
    }
  } elseif ($actionType -eq 'type') {
    if ($useForeground -and $null -ne $action.element) {
      $item = Find-Element ([int]$action.element)
      if ($null -ne $item) {
        if (-not (Invoke-ElementAction $item 'focus')) {
          $target = Resolve-ElementPoint ([int]$action.element)
          if ($null -ne $target) {
            if (-not [AstraviaWindowsNative]::PostMouseClick([int]$target.x, [int]$target.y, $false, [IntPtr]$ctx.hwnd)) {
              Fail 'act-blocked' 'target control is not reachable inside the observed window'
            }
          }
        }
        Start-Sleep -Milliseconds 30
      }
    }
    $text = [string]$action.text
    if (-not $text) { Fail 'act-failed' 'empty text' }
    if ($useForeground) {
      [AstraviaWindowsInput]::TypeText($text)
    } else {
      $typed = $false
      if ($null -ne $action.element) {
        $item = Find-Element ([int]$action.element)
        if ($null -ne $item -and $null -ne $item.automation) {
          try {
            $valuePattern = $null
            if ($item.automation.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$valuePattern)) {
              $valuePattern.SetValue($text)
              $typed = $true
            }
          } catch { }
          if (-not $typed) {
            try {
              $nativeHandle = [IntPtr]$item.automation.Current.NativeWindowHandle
              if ($nativeHandle -ne [IntPtr]::Zero) {
                $typed = [AstraviaWindowsNative]::PostText($nativeHandle, $text)
              }
            } catch { }
          }
        }
      }
      if (-not $typed) {
        try {
          $focusHandle = [AstraviaWindowsNative]::GetFocusedWindow([IntPtr]$ctx.hwnd)
          if ($focusHandle -ne [IntPtr]::Zero) {
            $typed = [AstraviaWindowsNative]::PostText($focusHandle, $text)
          }
        } catch { }
      }
      if (-not $typed) { $typed = [AstraviaWindowsNative]::PostText([IntPtr]$ctx.hwnd, $text) }
      if (-not $typed) { Fail 'background-input-unavailable' 'target window cannot receive background text input' }
    }
  } elseif ($actionType -eq 'key') {
    $vk = [int]$action.vk
    [int[]]$modifierVks = @()
    if ($null -ne $action.modifiers) {
      foreach ($modifier in @($action.modifiers)) {
        $modifierVks += [int]$modifier
      }
    }
    $isAltF4 = ($vk -eq 0x73) -and ($modifierVks -contains 0x12)
    if ($isAltF4 -and -not $useForeground) {
      if (-not (Close-TargetWindow)) {
        Fail 'act-failed' 'target window did not close'
      }
    } elseif ($useForeground) {
      [AstraviaWindowsInput]::KeyPress([uint16]$vk, [uint16[]]$modifierVks)
    } else {
      $keyTarget = [IntPtr]$ctx.hwnd
      try {
        $focusHandle = [AstraviaWindowsNative]::GetFocusedWindow([IntPtr]$ctx.hwnd)
        if ($focusHandle -ne [IntPtr]::Zero) { $keyTarget = $focusHandle }
      } catch { }
      [void][AstraviaWindowsNative]::PostKey($keyTarget, [int]$vk, [int[]]$modifierVks)
    }
  } elseif ($actionType -eq 'scroll') {
    $target = Resolve-Point $action.point $true
    $dx = 0
    $dy = 0
    if ($null -ne $action.dx) { $dx = [int]$action.dx }
    if ($null -ne $action.dy) { $dy = [int]$action.dy }
    if (-not [AstraviaWindowsNative]::PostMouseScroll([int]$target.x, [int]$target.y, $dy, $dx, [IntPtr]$ctx.hwnd)) {
      Fail 'act-blocked' 'target scroll surface is not reachable inside the observed window'
    }
  } elseif ($actionType -eq 'drag') {
    $from = Resolve-Point $action.from $false
    $to = Resolve-Point $action.to $false
    if ($null -eq $from -or $null -eq $to) { Fail 'act-failed' 'missing drag points' }
    $topGuard = [Math]::Max(48, [int]($ctx.height * 0.10))
    if ((($from.y - $ctx.top) -lt $topGuard) -or (($to.y - $ctx.top) -lt $topGuard)) {
      Fail 'act-blocked' 'drag starts or ends in the window title bar; refusing to move the window'
    }
    if ((($from.x - $ctx.left) -lt 10) -or (($ctx.right - $from.x) -lt 10) -or (($ctx.bottom - $from.y) -lt 10)) {
      Fail 'act-blocked' 'drag starts on a window border; refusing to resize or move the window'
    }
    if (-not [AstraviaWindowsNative]::PostMouseDrag([int]$from.x, [int]$from.y, [int]$to.x, [int]$to.y, [IntPtr]$ctx.hwnd)) {
      Fail 'act-blocked' 'target drag surface is not reachable inside the observed window'
    }
  } elseif ($actionType -eq 'wait') {
    $ms = 500
    if ($null -ne $action.milliseconds) { $ms = [Math]::Max(0, [Math]::Min(4000, [int]$action.milliseconds)) }
    Start-Sleep -Milliseconds $ms
  } else {
    Fail 'invalid_request' ('unsupported action type: ' + $actionType)
  }

  $afterHwnd = [AstraviaWindowsNative]::GetForegroundWindow()
  [uint32]$afterPid = 0
  [void][AstraviaWindowsNative]::GetWindowThreadProcessId($afterHwnd, [ref]$afterPid)
  Write-Json @{
    ok = $true
    wasForeground = [bool]$ctx.foreground
    foreground = @{ hwnd = [string]$afterHwnd; pid = [int]$afterPid }
  }
  exit 0
}

Fail 'bad-request' ('unsupported request mode: ' + [string]$request.mode)
`;
