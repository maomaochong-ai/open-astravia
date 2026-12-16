package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"time"
)

const executableName = "Astravia.exe"

// maxLaunchAttempts 是 pending 版本允许的启动次数。后台更新写下的 pending 只代表
// 「刚切到新版本、还没报到健康」，不是「已经失败」；连续这么多次启动后仍没有应用
// 回写健康，才认为新版本起不来并回滚。
const maxLaunchAttempts = 2

var versionPattern = regexp.MustCompile(`^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$`)

type versionPointer struct {
	Version         string `json:"version"`
	PreviousVersion string `json:"previousVersion,omitempty"`
	Pending         bool   `json:"pending,omitempty"`
	Attempts        int    `json:"attempts,omitempty"`
}

func isValidVersion(version string) bool {
	return version != "." && version != ".." && versionPattern.MatchString(version)
}

func readPointer(path string) (versionPointer, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return versionPointer{}, err
	}
	var pointer versionPointer
	if err := json.Unmarshal(data, &pointer); err != nil {
		return versionPointer{}, err
	}
	if !isValidVersion(pointer.Version) {
		return versionPointer{}, errors.New("invalid version pointer")
	}
	if pointer.PreviousVersion != "" && !isValidVersion(pointer.PreviousVersion) {
		return versionPointer{}, errors.New("invalid previous version pointer")
	}
	if pointer.Attempts < 0 {
		return versionPointer{}, errors.New("invalid launch attempts")
	}
	return pointer, nil
}

func executableForVersion(root string, version string) string {
	return filepath.Join(root, "versions", version, executableName)
}

func existingExecutable(root string, version string) string {
	if !isValidVersion(version) {
		return ""
	}
	target := executableForVersion(root, version)
	info, err := os.Stat(target)
	if err != nil || info.IsDir() {
		return ""
	}
	return target
}

func writePointer(path string, pointer versionPointer) {
	data, err := json.Marshal(pointer)
	if err != nil {
		return
	}
	_ = os.MkdirAll(filepath.Dir(path), 0o755)
	_ = os.WriteFile(path, append(data, '\n'), 0o644)
}

// rollbackPointer 退回上一个可用版本；没有就删掉本地指针，交给内置版本兜底。
func rollbackPointer(localPointerPath string, localRoot string, pointer versionPointer) string {
	if previous := existingExecutable(localRoot, pointer.PreviousVersion); previous != "" {
		writePointer(localPointerPath, versionPointer{Version: pointer.PreviousVersion})
		return previous
	}
	_ = os.Remove(localPointerPath)
	return ""
}

// resolvePendingTarget 处理「刚切换过来的版本」。
//
// 旧实现直接在第一次启动时回滚到 previousVersion，于是后台更新写完指针就退出、
// 新版本从未启动的场景被固化成「永久降级」：用户重开多少次都停在旧版本。现在只有
// 版本目录不完整、或连续 maxLaunchAttempts 次启动都没报到健康时才回滚，正常启动
// 则累加尝试次数并跑新版本；应用 ready 后会把 pending 清掉（见 markCurrentVersionHealthy）。
func resolvePendingTarget(localPointerPath string, localRoot string, pointer versionPointer) string {
	candidate := existingExecutable(localRoot, pointer.Version)
	if candidate == "" || pointer.Attempts >= maxLaunchAttempts {
		return rollbackPointer(localPointerPath, localRoot, pointer)
	}
	pointer.Attempts++
	writePointer(localPointerPath, pointer)
	return candidate
}

func resolveLaunchTarget(installRoot string, localRoot string) string {
	localPointerPath := filepath.Join(localRoot, "current.json")
	if pointer, err := readPointer(localPointerPath); err == nil {
		if pointer.Pending {
			if target := resolvePendingTarget(localPointerPath, localRoot, pointer); target != "" {
				return target
			}
		} else if target := existingExecutable(localRoot, pointer.Version); target != "" {
			return target
		}
	}

	bundledPointer, err := readPointer(filepath.Join(installRoot, "current.json"))
	if err != nil {
		return ""
	}
	return existingExecutable(installRoot, bundledPointer.Version)
}

// Chromium 在拉起 GPU / 渲染进程时的致命错误、安全软件直接结束进程，都会让 Electron
// 在窗口出现前就退出，用户只看到「点了没反应」。启动后这段时间内非零退出就当作启动失败。
// 正常退出（第二实例交给已运行的实例、更新后重启）退出码都是 0。
const startupWatchWindow = 10 * time.Second

type startupResult struct {
	exitedEarly bool
	exitCode    int
}

func watchStartup(command *exec.Cmd, window time.Duration) (startupResult, error) {
	// Do NOT set HideWindow / STARTF_USESHOWWINDOW+SW_HIDE.
	// That overrides the child GUI process's first ShowWindow and leaves the
	// Electron main window with WS_VISIBLE cleared (tray-only, no UI).
	// Launcher itself is built with -H=windowsgui so no console flashes.
	if err := command.Start(); err != nil {
		return startupResult{}, err
	}
	exited := make(chan int, 1)
	go func() {
		_ = command.Wait()
		// 拿不到退出状态时判断不了是不是失败，按正常退出处理，不弹窗打扰。
		code := 0
		if command.ProcessState != nil {
			code = command.ProcessState.ExitCode()
		}
		exited <- code
	}()
	select {
	case code := <-exited:
		return startupResult{exitedEarly: true, exitCode: code}, nil
	case <-time.After(window):
		return startupResult{}, nil
	}
}

// 和桌面端 getAstraviaHomePath 同一套规则：ASTRAVIA_HOME 优先，否则 ~/<ASTRAVIA_CONFIG_DIR 或 .astravia>。
func astraviaHomePath() string {
	if explicit := os.Getenv("ASTRAVIA_HOME"); explicit != "" {
		return explicit
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return ""
	}
	dirName := os.Getenv("ASTRAVIA_CONFIG_DIR")
	if dirName == "" {
		dirName = ".astravia"
	}
	return filepath.Join(home, dirName)
}

// 日志在 logs/，崩溃转储在 crash-dumps/，同属这个目录。
func diagnosticsDir() string {
	return filepath.Join(astraviaHomePath(), "desktop-app")
}

func launchFailureMessage(chinese bool, exitCode int, dir string) string {
	code := uint32(exitCode)
	if chinese {
		return fmt.Sprintf("Astravia 没能启动（退出代码 0x%08X）。\n\n"+
			"常见原因是安全软件拦截了 Astravia，或显卡驱动异常。可以把 Astravia 的安装目录加入安全软件的信任列表后再试。\n\n"+
			"反馈问题时，请附上这个目录里的日志和崩溃转储：\n%s\n\n"+
			"现在打开这个目录吗？", code, dir)
	}
	return fmt.Sprintf("Astravia could not start (exit code 0x%08X).\n\n"+
		"This is usually caused by security software blocking Astravia, or by a graphics driver problem. "+
		"Try adding the Astravia install folder to your security software's allow list, then start Astravia again.\n\n"+
		"When reporting the problem, please attach the logs and crash dumps from this folder:\n%s\n\n"+
		"Open this folder now?", code, dir)
}

func main() {
	launcherPath, err := os.Executable()
	if err != nil {
		return
	}
	localAppData, err := os.UserCacheDir()
	if err != nil {
		return
	}
	installRoot := filepath.Dir(launcherPath)
	localRoot := filepath.Join(localAppData, "Astravia")
	target := resolveLaunchTarget(installRoot, localRoot)
	if target == "" {
		return
	}
	command := exec.Command(target, os.Args[1:]...)
	command.Dir = filepath.Dir(target)
	result, err := watchStartup(command, startupWatchWindow)
	if err != nil || !result.exitedEarly || result.exitCode == 0 {
		return
	}
	dir := diagnosticsDir()
	if confirmOpenFolder(launchFailureMessage(systemUILanguageIsChinese(), result.exitCode, dir)) {
		_ = os.MkdirAll(dir, 0o755)
		openFolder(dir)
	}
}
