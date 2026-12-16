# ADR-0214：WSL 是本机的另一台 POSIX 主机，不是另一个 shell

> 对应上游 `openvetta/open-vetta` 的 ADR-0169。本仓 0169 已被「MCP 安装范围与只读来源」占用，按本仓编号规则顺延为 0214。

## 状态

已接受（本机 shell 选择与 WSL 传输已实现；WSL 终端与添加项目入口见「后果」）。

## 背景

Windows 用户反复报「Git Bash 用不了」「WSL 用不了」。核查后是两件性质不同的事：

- **Git Bash 是同一个文件的另一种命令语言。** 命令该由 `bash -lc` 执行，但读写文件仍由本机 Node 完成，路径还是 `C:\...`。Git Bash 的 MSYS 运行时同时接受 Windows 路径，所以这条组合成立。
- **WSL 是另一台机器。** 文件工具在本机按 Windows 路径工作，发行版内的命令只认 `/mnt/c/...`。实测把 `shellPath` 指向 `C:\Windows\System32\bash.exe` 时，`cat 'C:\develop\...\package.json'` 报 `No such file`——工具交给模型的每个绝对路径在发行版里都不存在。

当时的实现还有三处具体缺口：`resolveNodeShell` 对任何自定义 shell 都只拼 `-c`（`wsl.exe` 因此每条命令失败）；内置终端把 `shellPath` 这个参数定义了却从没人赋值，且只用写死的安装路径找 pwsh，装在非默认目录时静默退到 PowerShell 5.1（`&&` 在那里是语法错误）；Windows 沙盒把 `resolveShell` 整个丢掉，配了 Git Bash 一开沙盒就换回 PowerShell。

## 决策

1. **两种 shell 走两条轨道。** Git Bash 是「换命令语言」：`resolveNodeShell` 按 shell 种类给参数（POSIX 用 `-lc`、PowerShell 用 `-NoProfile -NonInteractive -Command`、`cmd` 用 `/d /s /c`），执行位置不变。WSL 是「换机器」：按远端 POSIX 主机处理。
2. **WSL 复用 `ssh://` 项目的整条远端链路，不新增 scheme。** 主机配置加 `kind?: "ssh" | "wsl"`（缺省 ssh），`SshConnectionManager` 按 kind 选择 transport。`isSshProjectUri` 与项目主键因此完全不动——文件浏览器、预览、保存、会话路径、MCP 门禁等约 40 个 `isSshProjectUri` 分支原样工作。代价是 scheme 名与「可能是 WSL」不完全一致，接受。
3. **传输是可替换的一个方法。** `SshConnection.buildArgv()` 是唯一扩展点：cwd、超时取消、远端进程组回收、`LC_ALL=C` 解析、字节流读写全部与传输无关，`WslConnection` 只把它换成 `wsl.exe -d <distro> --exec /bin/sh -c <命令串>`。
4. **命令串必须走 `--exec`，不能用 `--`。** 实测 `wsl.exe --` 会把参数拼成命令行再解析一遍，引号与 `$` 被吃掉（`printf %s "$1"` 拿到空值、写文件报 `cannot create :`）。`--exec` 是 exec 语义，整条命令串作为一个 argv 元素到达发行版。代价是需要 WSL 0.58 及以上。
5. **不设 `--cd`。** cwd 由命令串里的 `cd` 负责，与 ssh 一致，也不依赖只有较新 WSL 才有的 `--cd`。
6. **`WSL_UTF8=1` 且按行丢弃客户端诊断。** 不设时 `wsl.exe` 自己的输出是 UTF-16LE（UTF-8 解码得到间隔乱码）；它每次调用都会先打一行 `wsl: ...` 客户端警告，那不是命令结果，混进工具输出会误导模型。
7. **把 `wsl.exe`／`System32\bash.exe` 填进 `shellPath` 直接报错。** 明确指向「用 WSL 项目」，而不是让之后每条命令都失败。

## 取舍

- 用 `ssh://` 承载 WSL 让 scheme 名变得比事实宽；换成独立 scheme 会牵动约 40 个「是不是远端项目」的分支，而收益只是命名。
- WSL 项目没有本机沙盒（与 ssh 项目同一策略），也没有 helper 加速：每次文件操作一次 `wsl.exe` 冷启动。
- 端口转发对 WSL 是空操作：WSL 2 的端口本就出现在 Windows localhost 上；关掉 `localhostForwarding` 的用户会看到预览连不上。
- `shellPath` 只影响本机 shell，不参与 WSL 项目——两个旋钮语义不同，不合并。

## 备选方案

- 把 WSL 当成一个 shell：路径语义不成立（见背景），未采用。
- 为 WSL 新增 `wsl://` scheme：约 40 个分支点全部要审，未采用；保留 scheme、扩展主机种类更小也更一致。
- 在路径边界做 Windows↔POSIX 双向翻译，让 WSL 能直接打开 `C:\...` 项目：翻译面覆盖 read/write/edit/grep/glob/find 的输入与输出、错误信息与锚点，任何一处漏掉都会静默读写到另一个文件，未采用。
- 通过 `\\wsl$\<distro>\...` 直接访问发行版文件：9p 语义与权限、大小写、符号链接都和 Linux 侧不同，且只覆盖 WSL 2，未采用。

## 后果

- Git Bash：设置 `shellPath` 后命令与内置终端一起切到 POSIX 语法；`shellCommandPrefix` 现在真的会拼进每条命令（此前只被设置页与 CLI 的 `!` 通道读，桌面端命令路径从未读它）。
- `.claude` 的 `.sh` Hook 按 `where git.exe` 反推 Git Bash（`<root>\cmd\git.exe` → `<root>\bin\bash.exe`），不再只认 `C:\Program Files\Git`：Git 装在非默认目录时，旧实现会因为 `where bash` 只命中 WSL 启动器而判定「没装 Bash」。
- 已手配 `shellPath` 的用户命令从 `-c` 变为 `-lc`：能拿到 profile 里的 PATH，代价是 profile 里的 echo 可能出现在输出前面。
- WSL 主机：命令、搜索、文件读写、端口列举可用；交互式终端由桌面端用 node-pty 起 `wsl.exe --cd <发行版内路径>`，是真 tty，尺寸可自适应（不像 `ssh -tt` 需要降级）。
- 添加 WSL 项目走既有链路：设置 → SSH 主机里新建一台「本机 WSL」主机（从 `wsl -l -q` 的探测结果里选发行版），添加项目时在远程主机列表里选它并浏览目录。
- WSL 项目的 git 面板与 `.claude` hooks 仍在本机执行，与 SSH 项目同一限制。
