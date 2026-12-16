package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func writeExecutable(t *testing.T, root string, version string) string {
	t.Helper()
	target := executableForVersion(root, version)
	if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(target, []byte("exe"), 0o755); err != nil {
		t.Fatal(err)
	}
	return target
}

func TestResolveLaunchTargetUsesActiveLocalVersion(t *testing.T) {
	installRoot := t.TempDir()
	localRoot := t.TempDir()
	writeExecutable(t, installRoot, "1.0.0")
	localTarget := writeExecutable(t, localRoot, "1.1.0")
	writePointer(filepath.Join(installRoot, "current.json"), versionPointer{Version: "1.0.0"})
	writePointer(filepath.Join(localRoot, "current.json"), versionPointer{Version: "1.1.0"})

	if target := resolveLaunchTarget(installRoot, localRoot); target != localTarget {
		t.Fatalf("expected %s, got %s", localTarget, target)
	}
}

// pending 只表示「刚切到新版本、还没报到健康」。这里必须启动新版本：旧实现直接在
// 第一次启动时回滚，正是「后台更新完成、重开仍是旧版本」的成因。
func TestResolveLaunchTargetLaunchesPendingVersionFirst(t *testing.T) {
	installRoot := t.TempDir()
	localRoot := t.TempDir()
	writeExecutable(t, installRoot, "1.0.0")
	writeExecutable(t, localRoot, "1.1.0")
	pendingTarget := writeExecutable(t, localRoot, "1.2.0")
	writePointer(filepath.Join(installRoot, "current.json"), versionPointer{Version: "1.0.0"})
	pointerPath := filepath.Join(localRoot, "current.json")
	writePointer(pointerPath, versionPointer{
		Version:         "1.2.0",
		PreviousVersion: "1.1.0",
		Pending:         true,
	})

	if target := resolveLaunchTarget(installRoot, localRoot); target != pendingTarget {
		t.Fatalf("expected %s, got %s", pendingTarget, target)
	}
	pointer, err := readPointer(pointerPath)
	if err != nil {
		t.Fatal(err)
	}
	if pointer.Version != "1.2.0" || pointer.Attempts != 1 || !pointer.Pending {
		t.Fatalf("expected pending 1.2.0 with 1 attempt, got %+v", pointer)
	}
}

func TestResolveLaunchTargetRollsBackAfterRepeatedPendingLaunches(t *testing.T) {
	installRoot := t.TempDir()
	localRoot := t.TempDir()
	writeExecutable(t, installRoot, "1.0.0")
	previousTarget := writeExecutable(t, localRoot, "1.1.0")
	writeExecutable(t, localRoot, "1.2.0")
	writePointer(filepath.Join(installRoot, "current.json"), versionPointer{Version: "1.0.0"})
	pointerPath := filepath.Join(localRoot, "current.json")
	writePointer(pointerPath, versionPointer{
		Version:         "1.2.0",
		PreviousVersion: "1.1.0",
		Pending:         true,
		Attempts:        maxLaunchAttempts,
	})

	if target := resolveLaunchTarget(installRoot, localRoot); target != previousTarget {
		t.Fatalf("expected %s, got %s", previousTarget, target)
	}
	pointer, err := readPointer(pointerPath)
	if err != nil {
		t.Fatal(err)
	}
	if pointer.Version != "1.1.0" || pointer.Pending {
		t.Fatalf("expected a clean 1.1.0 pointer, got %+v", pointer)
	}
}

// 版本目录不完整说明这次升级根本没装成，必须立刻回退而不是重试。
func TestResolveLaunchTargetRollsBackWhenPendingVersionIsMissing(t *testing.T) {
	installRoot := t.TempDir()
	localRoot := t.TempDir()
	writeExecutable(t, installRoot, "1.0.0")
	previousTarget := writeExecutable(t, localRoot, "1.1.0")
	writePointer(filepath.Join(installRoot, "current.json"), versionPointer{Version: "1.0.0"})
	writePointer(filepath.Join(localRoot, "current.json"), versionPointer{
		Version:         "1.2.0",
		PreviousVersion: "1.1.0",
		Pending:         true,
	})

	if target := resolveLaunchTarget(installRoot, localRoot); target != previousTarget {
		t.Fatalf("expected %s, got %s", previousTarget, target)
	}
}

func TestResolveLaunchTargetFallsBackToBundledVersion(t *testing.T) {
	installRoot := t.TempDir()
	localRoot := t.TempDir()
	bundledTarget := writeExecutable(t, installRoot, "1.0.0")
	writePointer(filepath.Join(installRoot, "current.json"), versionPointer{Version: "1.0.0"})
	writePointer(filepath.Join(localRoot, "current.json"), versionPointer{
		Version:         "1.1.0",
		PreviousVersion: "1.0.0",
		Pending:         true,
	})

	if target := resolveLaunchTarget(installRoot, localRoot); target != bundledTarget {
		t.Fatalf("expected %s, got %s", bundledTarget, target)
	}
}

func TestReadPointerRejectsNegativeAttempts(t *testing.T) {
	path := filepath.Join(t.TempDir(), "current.json")
	writePointer(path, versionPointer{Version: "1.2.0", Pending: true, Attempts: -1})

	if _, err := readPointer(path); err == nil {
		t.Fatal("expected negative attempts to be rejected")
	}
}


func exitCommand(t *testing.T, code string) *exec.Cmd {
	t.Helper()
	if runtime.GOOS == "windows" {
		return exec.Command("cmd", "/c", "exit "+code)
	}
	return exec.Command("sh", "-c", "exit "+code)
}

func TestWatchStartupReportsEarlyNonZeroExit(t *testing.T) {
	result, err := watchStartup(exitCommand(t, "3"), 5*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	if !result.exitedEarly || result.exitCode != 3 {
		t.Fatalf("expected early exit with code 3, got %+v", result)
	}
}

func TestWatchStartupTreatsCleanExitAsEarlyZero(t *testing.T) {
	result, err := watchStartup(exitCommand(t, "0"), 5*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	if !result.exitedEarly || result.exitCode != 0 {
		t.Fatalf("expected early clean exit, got %+v", result)
	}
}

func TestWatchStartupStopsWatchingAfterWindow(t *testing.T) {
	command := exec.Command("sleep", "5")
	if runtime.GOOS == "windows" {
		command = exec.Command("ping", "-n", "6", "127.0.0.1")
	}
	result, err := watchStartup(command, 100*time.Millisecond)
	if err != nil {
		t.Fatal(err)
	}
	defer command.Process.Kill()
	if result.exitedEarly {
		t.Fatalf("expected the app to still be running, got %+v", result)
	}
}

func TestLaunchFailureMessageFollowsLanguage(t *testing.T) {
	dir := filepath.Join("C:", "Users", "me", ".astravia", "desktop-app")
	chinese := launchFailureMessage(true, -2147483645, dir)
	english := launchFailureMessage(false, -2147483645, dir)
	for _, message := range []string{chinese, english} {
		if !strings.Contains(message, "0x80000003") || !strings.Contains(message, dir) {
			t.Fatalf("message must carry the exit code and folder: %q", message)
		}
	}
	if !strings.Contains(chinese, "没能启动") || !strings.Contains(english, "could not start") {
		t.Fatalf("wrong language: %q / %q", chinese, english)
	}
}
