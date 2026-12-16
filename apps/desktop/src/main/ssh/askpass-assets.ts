import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getAstraviaHomePath } from "@astravia/action-rpc";

/**
 * OpenSSH 执行的那个 askpass 程序。
 *
 * 入口在运行时写出来，而不是随包分发：内容只有几十行且完全由本进程决定，运行时生成就不必
 * 在打包清单、asar 解包和代码签名三处各维护一遍路径。
 *
 * 真正的逻辑用 Electron 自带的 Node 运行（`ELECTRON_RUN_AS_NODE=1`），这样不要求用户
 * 机器上装有 node。入口形态必须分平台，因为两个平台启动 askpass 的方式根本不同：
 *
 * - POSIX：`SSH_ASKPASS` 交给 shell 解释，所以写一个 `/bin/sh` 脚本，`exec` 掉自己换成
 *   Electron，进程号不变，`process.ppid` 就是那个 `ssh`。
 * - Windows：`ssh.exe` 用 `CreateProcess` **直接**启动 `SSH_ASKPASS`，中间没有 shell，
 *   因此入口必须是一个真正的 `.exe`。`.cmd` 过不了 CreateProcess（Node 报 spawn EINVAL），
 *   直接指向 Electron 也不行——`ELECTRON_RUN_AS_NODE` 下 Node 把 argv[1] 当脚本路径，
 *   而 ssh 传进来的 argv[1] 是提示文本。所以用 `build/askpass/astravia-askpass.exe`
 *   （`src/main/ssh/askpass-forwarder`，纯 Go 标准库）做一层什么都不改的转发。
 */

/** 转成 shell 双引号里安全的形式。路径可能含空格，用户名也可能含引号。 */
function quoteForShell(value: string): string {
	return `"${value.replace(/(["$`\\])/g, "\\$1")}"`;
}

/**
 * 这一轮认证的标识。
 *
 * 上层用它区分「同一轮认证的第二次追问」与「下一次连接」，从而判断存档口令是否已失效
 * （见 SshPromptService）。POSIX 上入口被 `exec` 顶替，`process.ppid` 就是那个 `ssh`；
 * Windows 上 Electron 是被 ssh 直接拉起的，ppid 同样指向 ssh，但为了不让判定依赖
 * 「谁拉起了 Electron」这一实现细节，宿主仍然把轮次写进环境变量，两边语义显式一致。
 */
const ASKPASS_ROUND_ENV = "ASTRAVIA_ASKPASS_ROUND";

const ASKPASS_ENTRY_SOURCE = `// 由 Astravia 运行时生成，手工修改会在下次启动时被覆盖。
//
// OpenSSH 把提示文本作为最后一个参数传进来，期待答案打到 stdout。确认类提示（首次主机
// 指纹核对）不看 stdout，只看退出码：0 视为「是」，非 0 视为「否」。
//
// 参数布局：POSIX 上入口脚本把 "$@" 原样转给本文件，argv[2] 就是提示；Windows 上
// Electron 本体是入口，argv 里先是脚本路径、再是提示，同样取 argv[2]。
const net = require("node:net");

const socketPath = process.env.ASTRAVIA_ASKPASS_SOCKET;
const token = process.env.ASTRAVIA_ASKPASS_TOKEN;
const prompt = process.argv[2] ?? "";
const hostId = process.env.ASTRAVIA_ASKPASS_HOST ?? "";
const promptEnv = process.env.SSH_ASKPASS_PROMPT ?? "";
// 优先用宿主写进来的轮次标识，两边语义才显式一致；没有就退回进程号。
const round = Number.parseInt(process.env.${ASKPASS_ROUND_ENV} ?? "", 10) || process.ppid;

if (!socketPath || !token) {
	// 没有回传通道就必须失败。这里若静默放行，确认类提示会变成「默认同意」。
	process.stderr.write("astravia askpass: missing channel\\n");
	process.exit(1);
}

const socket = net.createConnection(socketPath);
let buffer = "";
let settled = false;

function finish(code, answer) {
	if (settled) return;
	settled = true;
	if (typeof answer === "string" && answer.length > 0) process.stdout.write(answer + "\\n");
	socket.destroy();
	process.exit(code);
}

socket.on("connect", () => {
	socket.write(JSON.stringify({ token, hostId, prompt, promptEnv, round }) + "\\n");
});
socket.on("data", (chunk) => {
	buffer += chunk.toString("utf8");
	const newline = buffer.indexOf("\\n");
	if (newline === -1) return;
	let reply;
	try {
		reply = JSON.parse(buffer.slice(0, newline));
	} catch {
		finish(1);
		return;
	}
	// 用户取消、拒绝确认或通道拒绝，一律以非零退出让 ssh 放弃本次认证。
	finish(reply && reply.ok ? 0 : 1, reply ? reply.value : undefined);
});
socket.on("error", () => finish(1));
socket.on("close", () => finish(1));
`;

export interface AskpassAssets {
	/**
	 * 交给 `SSH_ASKPASS` 的入口。
	 *
	 * Windows 上是 `astravia-askpass.exe` 转发器，POSIX 上是生成的 shell 脚本。
	 */
	readonly scriptPath: string;
	/** 入口所在的目录；Windows 上定位转发器时用它。 */
	readonly directory: string;
	/**
	 * 入口需要的环境变量。
	 *
	 * Windows 上转发器要知道真正的逻辑文件在哪、以及用谁去运行它。
	 */
	readonly launcherEnv: Readonly<Record<string, string>>;
}

/** 逻辑文件名，两个平台共用。 */
const ENTRY_FILE_NAME = "askpass-entry.cjs";

/** Windows 转发器的文件名，与 `scripts/build-askpass-forwarder.mjs` 的产物一致。 */
const FORWARDER_FILE_NAME = "astravia-askpass.exe";

/**
 * askpass 缺件。
 *
 * 单独一个类而不是普通 Error：`fail()` 要把「这台机器上没有可用的密码提示入口」
 * 原样说给用户听，而准备失败在别处都意味着「退回没有 askpass 的状态」。两种失败混在
 * 一起时，用户只能在「连接失败」旁边看到一行 CreateProcessW 错误码。
 */
export class AskpassAssetError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "AskpassAssetError";
	}
}

/** 各平台的入口文件名。POSIX 是 shell 脚本；Windows 用转发器。 */
export function askpassEntryName(platform: NodeJS.Platform = process.platform): string {
	return platform === "win32" ? FORWARDER_FILE_NAME : "askpass.sh";
}

/**
 * 入口是否真的存在。
 *
 * 只对 Windows 有意义：POSIX 的脚本就在上一步写出来，而转发器是构建产物（`build:askpass`，
 * 需要 Go；二进制不入库）。它没被构建出来时，`ssh` 要到运行时才说「CreateProcessW failed」，
 * 而这台机器上根本不会有任何东西把它修好。
 */
export function isAskpassEntryReady(scriptPath: string): boolean {
	return scriptPath.length > 0 && existsSync(scriptPath);
}

/** 前置条件不满足时的说明。带上是哪一步产出的，用户才能自己补上。 */
export function describeMissingAskpassEntry(scriptPath: string): string {
	return (
		`The SSH password prompt helper is missing: ${scriptPath || "(empty path)"}. ` +
		"On Windows it is built by `bun run build:askpass` in apps/desktop and ships in the app's resources; " +
		"without it every login that needs a password, key passphrase or host-key confirmation fails."
	);
}

/**
 * 写出 askpass 的逻辑文件与平台入口。每次启动覆盖，保证内容与当前版本一致。
 *
 * `electronExecutablePath` 是 Electron 本体：POSIX 的脚本用它运行逻辑文件，
 * Windows 的转发器则用它（配合 `ELECTRON_RUN_AS_NODE`）运行同一个文件。
 * `forwarderPath` 是 Windows 转发器的绝对路径，由调用方按打包/开发布局给出。
 *
 * Windows 上转发器不存在时抛 {@link AskpassAssetError}：没有它这台机器就没有可用的
 * 密码提示通道，静默返回会让「连接失败」看起来像是网络或口令的问题。
 */
export function ensureAskpassAssets(
	electronExecutablePath: string,
	platform: NodeJS.Platform = process.platform,
	forwarderPath = "",
): AskpassAssets {
	const directory = join(getAstraviaHomePath(), "ssh");
	mkdirSync(directory, { recursive: true, mode: 0o700 });

	const entryPath = join(directory, ENTRY_FILE_NAME);
	writeFileSync(entryPath, ASKPASS_ENTRY_SOURCE, { mode: 0o600 });

	if (platform === "win32") {
		if (!isAskpassEntryReady(forwarderPath)) throw new AskpassAssetError(describeMissingAskpassEntry(forwarderPath));
		return {
			// 转发器是真正的 PE 文件，CreateProcess 才能启动它。
			scriptPath: forwarderPath,
			directory,
			launcherEnv: {
				// 逻辑文件位置：ssh 只追加提示文本，没有位置再传一个脚本路径。
				ASTRAVIA_ASKPASS_ENTRY: entryPath,
				// 用谁来运行它：Electron 自带 Node，用户机器不必装 node。
				ASTRAVIA_ASKPASS_LAUNCHER: electronExecutablePath,
			},
		};
	}

	const scriptPath = join(directory, askpassEntryName(platform));
	const script = [
		"#!/bin/sh",
		"# 由 Astravia 运行时生成。",
		`ELECTRON_RUN_AS_NODE=1 exec ${quoteForShell(electronExecutablePath)} ${quoteForShell(entryPath)} "$@"`,
		"",
	].join("\n");
	writeFileSync(scriptPath, script, { mode: 0o700 });
	// writeFileSync 的 mode 会被 umask 削减，显式补一次可执行位。
	chmodSync(scriptPath, 0o700);

	return { scriptPath, directory, launcherEnv: {} };
}
