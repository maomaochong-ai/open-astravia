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
  # 先按可执行文件 / 路径 / 协议 URI 直接启动。
  try {
    Start-Process -FilePath $launchName | Out-Null
    Write-Json @{ ok = $true; resolved = $launchName }
    exit 0
  } catch {
    $directError = $_.Exception.Message
  }
  # 再按 Windows 当前安装的应用动态解析名称：开始菜单快捷方式 + AppID（Get-StartApps）。
  $wanted = Normalize-AppName $launchName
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
          Start-Process -FilePath $best.Target | Out-Null
        } else {
          Start-Process -FilePath 'explorer.exe' -ArgumentList ('shell:AppsFolder\\' + $best.Target) | Out-Null
        }
        Write-Json @{ ok = $true; resolved = $best.Display }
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

public static class AstraviaWindowsNative {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out AstraviaNativeRect rect);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int index);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] private static extern IntPtr SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out AstraviaNativeRect value, int size);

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

function Get-ForegroundContext {
  $hwnd = [AstraviaWindowsNative]::GetForegroundWindow()
  if ($hwnd -eq [IntPtr]::Zero) { return @{ error = 'no-frontmost'; message = 'no foreground window' } }
  [uint32]$procId = 0
  [void][AstraviaWindowsNative]::GetWindowThreadProcessId($hwnd, [ref]$procId)
  if ($null -ne $request.excludePid) {
    if ([uint32]$request.excludePid -eq $procId) {
      return @{ error = 'self-capture'; message = 'foreground window belongs to the excluded process' }
    }
  }
  $rect = New-Object AstraviaNativeRect
  if (-not [AstraviaWindowsNative]::TryGetWindowBounds($hwnd, [ref]$rect)) {
    return @{ error = 'no-window'; message = 'no foreground window bounds' }
  }
  $width = $rect.Right - $rect.Left
  $height = $rect.Bottom - $rect.Top
  if ($width -le 0 -or $height -le 0) {
    return @{ error = 'no-window'; message = 'foreground window has no size' }
  }
  return @{
    hwnd = $hwnd
    left = $rect.Left
    top = $rect.Top
    right = $rect.Right
    bottom = $rect.Bottom
    width = $width
    height = $height
  }
}

$ctx = Get-ForegroundContext
if ($ctx.ContainsKey('error')) { Fail $ctx.error $ctx.message }

if ($request.mode -eq 'screenshot') {
  Add-Type -AssemblyName System.Drawing
  $vx = [AstraviaWindowsNative]::GetSystemMetrics(76)
  $vy = [AstraviaWindowsNative]::GetSystemMetrics(77)
  $vw = [AstraviaWindowsNative]::GetSystemMetrics(78)
  $vh = [AstraviaWindowsNative]::GetSystemMetrics(79)
  $capLeft = [Math]::Max($ctx.left, $vx)
  $capTop = [Math]::Max($ctx.top, $vy)
  $capRight = [Math]::Min($ctx.right, $vx + $vw)
  $capBottom = [Math]::Min($ctx.bottom, $vy + $vh)
  $capWidth = $capRight - $capLeft
  $capHeight = $capBottom - $capTop
  if ($capWidth -le 0 -or $capHeight -le 0) { Fail 'no-window' 'foreground window is off screen' }
  try {
    $bitmap = New-Object System.Drawing.Bitmap($capWidth, $capHeight)
    try {
      $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
      try {
        $graphics.CopyFromScreen($capLeft, $capTop, 0, 0, (New-Object System.Drawing.Size($capWidth, $capHeight)))
      } finally {
        $graphics.Dispose()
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
  Write-Json @{ ok = $true; dataUrl = ('data:image/png;base64,' + $base64) }
  exit 0
}

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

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
}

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
    if ($results.Count -ge 300) { break }
    $visited++
    if ($visited -gt 5000 -or [DateTime]::UtcNow -gt $deadline) { break }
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
    window = @{ x = $ctx.left; y = $ctx.top; w = $ctx.width; h = $ctx.height }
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

  function Resolve-ElementPoint {
    param([int]$Index)
    foreach ($item in $elements) {
      if ([int]$item.n -eq $Index) {
        return @{
          x = [int][Math]::Round(($item.screenLeft + $item.screenRight) / 2.0)
          y = [int][Math]::Round(($item.screenTop + $item.screenBottom) / 2.0)
        }
      }
    }
    return $null
  }

  function Invoke-Click {
    param($Point, [bool]$Double)
    [AstraviaWindowsInput]::MoveTo([int]$Point.x, [int]$Point.y)
    Start-Sleep -Milliseconds 15
    [AstraviaWindowsInput]::LeftDown()
    Start-Sleep -Milliseconds 20
    [AstraviaWindowsInput]::LeftUp()
    if ($Double) {
      Start-Sleep -Milliseconds 60
      [AstraviaWindowsInput]::LeftDown()
      Start-Sleep -Milliseconds 20
      [AstraviaWindowsInput]::LeftUp()
    }
  }

  if ($actionType -eq 'click' -or $actionType -eq 'double') {
    $target = $null
    if ($null -ne $action.element) { $target = Resolve-ElementPoint ([int]$action.element) }
    if ($null -eq $target) { $target = Resolve-Point $action.point $false }
    if ($null -eq $target) { Fail 'act-failed' 'no click target' }
    Invoke-Click $target ($actionType -eq 'double')
  } elseif ($actionType -eq 'type') {
    if ($null -ne $action.element) {
      $target = Resolve-ElementPoint ([int]$action.element)
      if ($null -ne $target) {
        Invoke-Click $target $false
        Start-Sleep -Milliseconds 30
      }
    }
    $text = [string]$action.text
    if (-not $text) { Fail 'act-failed' 'empty text' }
    [AstraviaWindowsInput]::TypeText($text)
  } elseif ($actionType -eq 'key') {
    $vk = [int]$action.vk
    [int[]]$modifierVks = @()
    if ($null -ne $action.modifiers) {
      foreach ($modifier in @($action.modifiers)) {
        $modifierVks += [int]$modifier
      }
    }
    [AstraviaWindowsInput]::KeyPress([uint16]$vk, [uint16[]]$modifierVks)
  } elseif ($actionType -eq 'scroll') {
    $target = Resolve-Point $action.point $true
    [AstraviaWindowsInput]::MoveTo([int]$target.x, [int]$target.y)
    Start-Sleep -Milliseconds 15
    $dx = 0
    $dy = 0
    if ($null -ne $action.dx) { $dx = [int]$action.dx }
    if ($null -ne $action.dy) { $dy = [int]$action.dy }
    [AstraviaWindowsInput]::Wheel($dy, $dx)
  } elseif ($actionType -eq 'drag') {
    $from = Resolve-Point $action.from $false
    $to = Resolve-Point $action.to $false
    if ($null -eq $from -or $null -eq $to) { Fail 'act-failed' 'missing drag points' }
    [AstraviaWindowsInput]::MoveTo([int]$from.x, [int]$from.y)
    Start-Sleep -Milliseconds 15
    [AstraviaWindowsInput]::LeftDown()
    for ($step = 1; $step -le 12; $step++) {
      $t = $step / 12.0
      $px = [int][Math]::Round($from.x + ($to.x - $from.x) * $t)
      $py = [int][Math]::Round($from.y + ($to.y - $from.y) * $t)
      [AstraviaWindowsInput]::MoveTo($px, $py)
      Start-Sleep -Milliseconds 8
    }
    [AstraviaWindowsInput]::LeftUp()
  } elseif ($actionType -eq 'wait') {
    $ms = 500
    if ($null -ne $action.milliseconds) { $ms = [Math]::Max(0, [Math]::Min(4000, [int]$action.milliseconds)) }
    Start-Sleep -Milliseconds $ms
  } else {
    Fail 'invalid_request' ('unsupported action type: ' + $actionType)
  }

  Write-Json @{ ok = $true }
  exit 0
}

Fail 'bad-request' ('unsupported request mode: ' + [string]$request.mode)
`;
