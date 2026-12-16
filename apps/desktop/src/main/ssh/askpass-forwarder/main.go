// Command astravia-askpass 是 Windows 上的 OpenSSH askpass 转发器。
//
// 存在的理由只有一个：Windows 的 `ssh.exe` 用 CreateProcess **直接**启动 `SSH_ASKPASS`
// 指向的文件，中间没有 shell。因此 `SSH_ASKPASS` 必须是一个真正的 PE 可执行文件：
//
//   - `.sh` 不是可执行格式，CreateProcess 报 ERROR_BAD_EXE_FORMAT；
//   - `.cmd` / `.bat` 需要 cmd.exe 解释，CreateProcess 同样拒绝（Node 侧报 spawn EINVAL）；
//   - `VAR=1 cmd` 这种前缀写法不是合法命令，OpenSSH 也不支持带参数的命令串；
//   - 直接拿 Electron 本体当入口也不行：`ELECTRON_RUN_AS_NODE` 下 Node 把 argv[1] 当成
//     脚本路径，而 ssh 传进来的 argv[1] 是提示文本，会去执行一个名叫提示文本的文件。
//
// 所以这里是一个什么都不做的转发器：把提示参数原样交给真正的逻辑文件（Node 脚本），
// 并把子进程的 stdout、stderr 与退出码原样带回去。答案走 stdout、确认类提示只看退出码，
// 这两条语义都由上游脚本决定，这里只负责不弄丢它们。
//
// 不参与远端传输：它与 ssh-helper 无关，只在本机运行。
package main

import (
	"errors"
	"os"
	"os/exec"
)

// entryEnv 指向真正的 askpass 逻辑（由主进程写出的 Node 脚本）。
// 用环境变量而不是命令行参数：ssh 只肯追加提示文本这一个参数，位置已经被占掉。
const entryEnv = "ASTRAVIA_ASKPASS_ENTRY"

// electronEnv 让 Electron 以 Node 身份运行脚本。主进程已经设过一次，
// 这里再设一次是为了「宿主忘了设」时也能工作——askpass 挂住的表现是连接超时，
// 排查成本极高，宁可多一道保险。
const electronEnv = "ELECTRON_RUN_AS_NODE"

func main() {
	entry := os.Getenv(entryEnv)
	if entry == "" {
		// 没有入口就必须失败：确认类提示若静默成功，等于让中间人静默通过。
		fail("astravia askpass: missing " + entryEnv)
	}
	launcher := os.Getenv("ASTRAVIA_ASKPASS_LAUNCHER")
	if launcher == "" {
		fail("astravia askpass: missing ASTRAVIA_ASKPASS_LAUNCHER")
	}

	// argv 原样转发：OpenSSH 把提示文本放在第一个参数，上游脚本按 argv[2] 读它。
	cmd := exec.Command(launcher, append([]string{entry}, os.Args[1:]...)...)
	cmd.Stdin = os.Stdin
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	cmd.Env = append(os.Environ(), electronEnv+"=1")

	err := cmd.Run()
	if err == nil {
		return
	}
	var exitErr *exec.ExitError
	if errors.As(err, &exitErr) {
		// 用户取消、拒绝确认都由子进程用非零退出表达，原样带回去让 ssh 放弃本次认证。
		os.Exit(exitErr.ExitCode())
	}
	fail("astravia askpass: " + err.Error())
}

func fail(message string) {
	os.Stderr.WriteString(message + "\n")
	os.Exit(1)
}
