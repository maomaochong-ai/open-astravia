import { describe, expect, it } from "vitest";
import {
	buildAskpassEnvironment,
	classifySshPrompt,
	describeAskpassSpawnFailure,
	isRememberableSshPrompt,
} from "./askpass.js";

describe("classifySshPrompt", () => {
	it("OpenSSH 8.4+ 明说是确认时直接采信", () => {
		expect(classifySshPrompt("Allow access to your key?", "confirm")).toBe("confirm");
	});

	it("识别首次连接的主机指纹核对", () => {
		// 这类提示必须由用户确认；默认放行等于让中间人静默通过。
		const prompt =
			"The authenticity of host 'build-01 (10.0.0.1)' can't be established.\n" +
			"ED25519 key fingerprint is SHA256:abc.\n" +
			"Are you sure you want to continue connecting (yes/no/[fingerprint])?";
		expect(classifySshPrompt(prompt)).toBe("confirm");
	});

	it("区分私钥密码与远端账号口令", () => {
		expect(classifySshPrompt("Enter passphrase for key '/Users/me/.ssh/id_ed25519': ")).toBe("passphrase");
		expect(classifySshPrompt("me@build-01's password: ")).toBe("password");
	});

	it("识别一次性验证码", () => {
		expect(classifySshPrompt("Verification code: ")).toBe("verification-code");
		expect(classifySshPrompt("Enter your OTP: ")).toBe("verification-code");
	});

	it("同时含验证码与 password 字样时判为验证码", () => {
		// 某些 PAM 配置会把两者拼在一句里；判成 password 会把一次性码当长期凭据记住。
		expect(classifySshPrompt("Password or verification code: ")).toBe("verification-code");
	});

	it("认不出来的提示按口令处理，而不是当成确认放行", () => {
		expect(classifySshPrompt("Something unexpected: ")).toBe("password");
	});
});

describe("isRememberableSshPrompt", () => {
	it("只记住长期凭据", () => {
		expect(isRememberableSshPrompt("password")).toBe(true);
		expect(isRememberableSshPrompt("passphrase")).toBe(true);
	});

	it("一次性验证码与确认不可记住", () => {
		// 记住一次性码没有意义，还会把它留在磁盘上。
		expect(isRememberableSshPrompt("verification-code")).toBe(false);
		expect(isRememberableSshPrompt("confirm")).toBe(false);
	});
});

describe("buildAskpassEnvironment", () => {
	it("强制走 askpass，不依赖 tty", () => {
		expect(buildAskpassEnvironment("/tmp/askpass.sh", undefined, "linux").SSH_ASKPASS_REQUIRE).toBe("force");
	});

	it("没有 DISPLAY 时补一个，照顾不认 SSH_ASKPASS_REQUIRE 的老版本", () => {
		expect(buildAskpassEnvironment("/tmp/askpass.sh", undefined, "linux").DISPLAY).toBe(":0");
	});

	it("已有 DISPLAY 时不覆盖用户的值", () => {
		expect(buildAskpassEnvironment("/tmp/askpass.sh", ":1", "linux").DISPLAY).toBeUndefined();
	});

	it("Windows 上不补 DISPLAY：那边不认它，而且会被透传给远端命令的环境", () => {
		// 设计记录 0124 要求本机环境变量不透传远端；Windows 版 OpenSSH 也从不读 DISPLAY。
		const env = buildAskpassEnvironment("C:\\Users\\me\\.astravia\\ssh\\askpass.cmd", undefined, "win32");
		expect(env.DISPLAY).toBeUndefined();
		expect(env.SSH_ASKPASS_REQUIRE).toBe("force");
	});
});

/**
 * 现场收到的报错原文：Windows 上 SSH_ASKPASS 指向了一个 shell 脚本。
 *
 * `CreateProcessW failed error:193` 是 Win32 的 ERROR_BAD_EXE_FORMAT，紧跟的
 * `ssh_askpass: posix_spawnp: Unknown error` 是同一次失败的翻译，两行都没有说
 * 「是你的密码提示程序起不来」。用户读到的只有「连接失败」。
 */
const WINDOWS_BAD_EXE_STDERR = [
	"CreateProcessW failed error:193",
	"ssh_askpass: posix_spawnp: Unknown error",
	"admin123@192.168.50.50: Permission denied (publickey,password).",
].join("\r\n");

describe("describeAskpassSpawnFailure", () => {
	it("把 CreateProcessW 的错误码翻成「密码提示程序起不来」", () => {
		const hint = describeAskpassSpawnFailure(WINDOWS_BAD_EXE_STDERR, "C:\\Astravia\\.astravia\\ssh\\askpass.sh");
		expect(hint).toContain("cannot start the password prompt helper");
		// 193 的成因是确定的：CreateProcess 不接受脚本，必须指向真 .exe。
		expect(hint).toContain("ERROR_BAD_EXE_FORMAT");
		expect(hint).toContain("askpass.sh");
	});

	it("入口文件不存在时说文件不存在，而不是笼统的「起不来」", () => {
		const hint = describeAskpassSpawnFailure(
			"CreateProcessW failed error:2\r\nssh_askpass: posix_spawnp: No such file",
		);
		expect(hint).toContain("does not exist");
	});

	it("没有 ssh 自己的 askpass 行时不往 stderr 上贴猜测", () => {
		// 「Connection refused」这类失败的归因完全不同，加上 askpass 只会误导。
		expect(describeAskpassSpawnFailure("ssh: connect to host 10.0.0.1 port 22: Connection refused")).toBeUndefined();
		expect(describeAskpassSpawnFailure("")).toBeUndefined();
	});
});
