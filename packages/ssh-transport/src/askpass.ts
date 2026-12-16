/**
 * OpenSSH 的交互提示分类。
 *
 * 系统 `ssh` 要口令时不读 stdin，而是执行 `SSH_ASKPASS` 指向的程序，把提示文本作为
 * 第一个参数传进去。程序把答案打到 stdout、退出码 0 表示可用。没有这条通道时，需要
 * 口令、私钥密码、2FA 或首次主机指纹确认的连接会一直挂到超时，而且看不出原因。
 *
 * 分类只看提示文本和 OpenSSH 8.4+ 提供的 `SSH_ASKPASS_PROMPT` 提示，不依赖具体版本。
 */

export type SshPromptKind =
	/** 是/否确认。典型是首次连接的主机指纹核对。答案由退出码表达，不走 stdout。 */
	| "confirm"
	/** 私钥密码。属于本机密钥，和远端账号无关。 */
	| "passphrase"
	/** 远端账号登录口令。 */
	| "password"
	/** 一次性验证码（2FA）。永远不该被记住。 */
	| "verification-code";

export interface SshPromptRequest {
	readonly kind: SshPromptKind;
	/** OpenSSH 给出的原始提示文本，原样展示给用户——它带着主机名等关键上下文。 */
	readonly prompt: string;
}

/**
 * 判断这次提示要用户做什么。
 *
 * `askpassPromptEnv` 是 OpenSSH 8.4+ 通过 `SSH_ASKPASS_PROMPT` 传的提示类型，
 * 取 `confirm` 时退出码就是答案；老版本没有这个变量，只能靠文本判断。
 */
export function classifySshPrompt(prompt: string, askpassPromptEnv?: string): SshPromptKind {
	if (askpassPromptEnv === "confirm") return "confirm";
	const text = prompt.toLowerCase();
	// 首次连接的主机指纹核对。必须由用户确认，不能默认放行。
	if (text.includes("(yes/no") || text.includes("authenticity of host") || text.includes("fingerprint)?")) {
		return "confirm";
	}
	if (text.includes("passphrase")) return "passphrase";
	// 放在 password 之前：某些 PAM 配置的提示同时含 "verification code" 和 "password"。
	if (
		text.includes("verification code") ||
		text.includes("one-time") ||
		text.includes("otp") ||
		text.includes("token") ||
		text.includes("2fa")
	) {
		return "verification-code";
	}
	return "password";
}

/**
 * 这种提示的答案可以记住吗。
 *
 * 一次性验证码记住没有意义且危险；确认类根本没有「答案」可存。
 */
export function isRememberableSshPrompt(kind: SshPromptKind): boolean {
	return kind === "passphrase" || kind === "password";
}

export interface SshAskpassEnvironment {
	readonly SSH_ASKPASS: string;
	readonly SSH_ASKPASS_REQUIRE: string;
	readonly DISPLAY?: string;
}

/**
 * 交给 `ssh` 子进程的 askpass 环境变量。
 *
 * `SSH_ASKPASS_REQUIRE=force` 让 OpenSSH 8.4+ 无论有没有 tty、有没有 DISPLAY 都走
 * askpass；老版本不认这个变量，只在 `DISPLAY` 非空时才用 askpass，所以在缺省时补一个。
 *
 * Windows 上不补 `DISPLAY`：Windows 版 OpenSSH 不认它，而且它会被原样透传给远端命令的
 * 环境（设计记录 0124 要求本机环境变量不透传远端）。Windows 的 askpass 入口换成 `.cmd`，
 * 见 desktop 的 `askpass-assets`。
 */
export function buildAskpassEnvironment(
	scriptPath: string,
	currentDisplay?: string,
	platform: NodeJS.Platform = process.platform,
): SshAskpassEnvironment {
	const needsDisplay = platform !== "win32" && currentDisplay === undefined;
	return {
		SSH_ASKPASS: scriptPath,
		SSH_ASKPASS_REQUIRE: "force",
		...(needsDisplay ? { DISPLAY: ":0" } : {}),
	};
}

/**
 * 把「ssh 起不来 askpass」的原话翻译成能归因的一句话。
 *
 * Windows 版 `ssh.exe` 用 posix_spawn 模拟层转 `CreateProcessW`，失败时只把 Win32 错误码
 * 原样打到 stderr（`CreateProcessW failed error:193`），后面跟一句
 * `ssh_askpass: posix_spawnp: Unknown error`，接着照常重试三次密码。用户看到的是
 * 「连接失败 + 一串看不懂的输出」，而原因其实很确定：`SSH_ASKPASS` 指向的东西起不来。
 * error 193 是 `ERROR_BAD_EXE_FORMAT`——典型是它指向了一个 shell 脚本（Windows 上
 * CreateProcess 不认）。error 2 是文件不存在，多见于没被构建出来的转发器。
 *
 * 只有真的出现 ssh 自己报的 askpass 行时才返回，绝不往无关的 stderr 上贴猜测。
 */
export function describeAskpassSpawnFailure(stderr: string, askpassPath?: string): string | undefined {
	if (!stderr.includes("ssh_askpass:") && !stderr.includes("CreateProcessW failed")) return undefined;
	const target = askpassPath ? ` (SSH_ASKPASS=${askpassPath})` : "";
	const win32 = /CreateProcessW failed error:(\d+)/i.exec(stderr);
	if (win32) {
		const code = Number(win32[1]);
		const reason =
			code === 193
				? "Windows refused to run it as a program (error 193, ERROR_BAD_EXE_FORMAT) — SSH_ASKPASS must point at a real .exe; a shell script can never be launched that way"
				: code === 2
					? "the file does not exist (error 2)"
					: code === 5
						? "Windows refused to run it (error 5, access denied)"
						: `Windows failed to start it (error ${code})`;
		return `ssh cannot start the password prompt helper${target}: ${reason}.`;
	}
	if (stderr.includes("ssh_askpass: posix_spawn")) {
		return `ssh cannot start the password prompt helper${target}.`;
	}
	return `ssh cannot execute the password prompt helper${target}.`;
}
