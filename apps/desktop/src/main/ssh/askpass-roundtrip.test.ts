import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ensureAskpassAssets } from "./askpass-assets.js";
import {
	createSshAskpassChannel,
	type SshAskpassChannel,
	type SshAskpassRequest,
	type SshPromptAnswer,
} from "./askpass-server.js";

const run = promisify(execFile);

const isWindows = process.platform === "win32";
/**
 * 仓库里已构建好的 Windows 转发器。
 *
 * 路径基准是 desktop 包根，而不是 `process.cwd()`：`run-vitest.mjs` 从仓库根启动，
 * cwd 指错时这里会拿到空路径，Windows 分支随后按「转发器不存在」失败——那等于让整条
 * 往返合同在缺件时静默变成一条错误的断言。转发器没构建出来（没跑过 build:askpass）
 * 才跳过 Windows 往返。
 */
const FORWARDER = join(import.meta.dirname, "..", "..", "..", "build", "askpass", "astravia-askpass.exe");

/**
 * 端到端验证 OpenSSH 与 Astravia 之间的 askpass 合同。
 *
 * 这条链路上全是只有真跑才会暴露的东西：入口能不能被 ssh 启动、答案是不是走 stdout、
 * 确认类提示是不是只看退出码。单元测试无法覆盖，而错了的表现是「连接一直挂到超时」，
 * 排查成本很高。
 *
 * 分平台各测一遍：Windows 上 `SSH_ASKPASS` 必须是真 `.exe`（ssh 用 CreateProcess 启动它，
 * 没有 shell），回传走命名管道；POSIX 上是 shell 脚本 + socket 文件。早先这条用例整体
 * skip 掉 Windows，于是 Windows 上的密码登录一直是坏的。
 */
describe("askpass 与 OpenSSH 的合同", () => {
	let channel: SshAskpassChannel;
	let scriptPath: string;
	const resolver = vi.fn(
		async (_request: SshAskpassRequest): Promise<SshPromptAnswer> => ({
			ok: true,
			value: "s3cret",
		}),
	);

	beforeAll(async () => {
		// 目录名刻意带空格：生成的入口与转发都必须正确引用路径。
		const home = await mkdtemp(join(tmpdir(), "astravia askpass "));
		vi.stubEnv("ASTRAVIA_HOME", home);
		channel = createSshAskpassChannel((request) => resolver(request));
		// 传 node 而不是 electron：入口里的 ELECTRON_RUN_AS_NODE 对 node 无害，
		// 被测的是入口本身的拼装与调用方式。
		scriptPath = ensureAskpassAssets(process.execPath, process.platform, FORWARDER).scriptPath;
	});

	afterEach(() => {
		resolver.mockClear();
	});

	function invoke(prompt: string, extraEnv: Record<string, string> = {}) {
		const env = {
			...process.env,
			ASTRAVIA_ASKPASS_SOCKET: channel.socketPath,
			ASTRAVIA_ASKPASS_TOKEN: channel.token,
			ASTRAVIA_ASKPASS_HOST: "h1",
			// Windows 上转发器要这两个变量才能找到并运行逻辑文件。
			ASTRAVIA_ASKPASS_ENTRY: join(process.env.ASTRAVIA_HOME ?? "", "ssh", "askpass-entry.cjs"),
			ASTRAVIA_ASKPASS_LAUNCHER: process.execPath,
			...extraEnv,
		};
		// 两个平台都是「CreateProcess 直接启动 SSH_ASKPASS」，区别只在入口是什么文件。
		return run(scriptPath, [prompt], { env, windowsHide: true });
	}

	it("口令提示：答案走 stdout，退出码为 0", async () => {
		resolver.mockResolvedValueOnce({ ok: true, value: "s3cret" });

		const { stdout } = await invoke("me@build-01's password: ");

		// OpenSSH 读的就是 stdout 的第一行。
		expect(stdout.trim()).toBe("s3cret");
		expect(resolver).toHaveBeenCalledWith(expect.objectContaining({ hostId: "h1", kind: "password" }));
	});

	it("把提示原文与主机标识带给主进程", async () => {
		const prompt = "Enter passphrase for key '/Users/me/.ssh/id_ed25519': ";
		resolver.mockResolvedValueOnce({ ok: true, value: "pp" });

		await invoke(prompt);

		expect(resolver).toHaveBeenCalledWith(expect.objectContaining({ hostId: "h1", kind: "passphrase", prompt }));
	});

	it("带上轮次标识，供上层区分认证轮次", async () => {
		// 上层靠它判断「同一轮里又被问了一次」，进而认定存档凭据已失效——认错轮次就会把
		// 刚存好的密码当场删掉。Windows 上入口中间隔着 cmd.exe，轮次只能由宿主发放。
		resolver.mockResolvedValueOnce({ ok: true, value: "pp" });

		await invoke("me@build-01's password: ", { ASTRAVIA_ASKPASS_ROUND: "42" });

		const [request] = resolver.mock.calls[0] as [{ round?: number }];
		expect(request.round).toBeTypeOf("number");
		expect(request.round).toBeGreaterThan(0);
		if (isWindows) {
			// 宿主给了就采信宿主：process.ppid 在这边指向 cmd.exe，不是 ssh。
			expect(request.round).toBe(42);
		}
	});

	it("宿主没给轮次时退回进程号，不会退化成「所有提示共用一轮」", async () => {
		resolver.mockResolvedValueOnce({ ok: true, value: "pp" });

		await invoke("me@build-01's password: ");

		const [request] = resolver.mock.calls[0] as [{ round?: number }];
		expect(request.round).toBeGreaterThan(0);
	});

	it("确认类提示：同意即退出 0，且不往 stdout 写东西", async () => {
		resolver.mockResolvedValueOnce({ ok: true });

		const { stdout } = await invoke("Are you sure you want to continue connecting (yes/no)?", {
			SSH_ASKPASS_PROMPT: "confirm",
		});

		expect(stdout).toBe("");
		expect(resolver).toHaveBeenCalledWith(expect.objectContaining({ kind: "confirm" }));
	});

	it("用户拒绝时以非零退出，让 ssh 放弃本次认证", async () => {
		resolver.mockResolvedValueOnce({ ok: false });

		await expect(invoke("Are you sure (yes/no)?")).rejects.toMatchObject({ code: 1 });
	});

	it("token 不对一律拒绝", async () => {
		// 地址可能出现在进程列表里，光靠它保密不够。
		await expect(invoke("password: ", { ASTRAVIA_ASKPASS_TOKEN: "wrong" })).rejects.toMatchObject({ code: 1 });
		expect(resolver).not.toHaveBeenCalled();
	});

	it("没有回传通道时拒绝，而不是静默放行", async () => {
		// 这里若退出 0，确认类提示就等于「默认同意」，中间人可以静默通过。
		await expect(invoke("Are you sure (yes/no)?", { ASTRAVIA_ASKPASS_SOCKET: "" })).rejects.toMatchObject({
			code: 1,
		});
	});

	it.runIf(isWindows)("Windows 的入口是真正的 .exe，ssh 能通过 CreateProcess 启动它", async () => {
		// 这正是 Windows 密码登录的路径。历史上这里是 .sh，CreateProcess 直接拒绝，
		// 于是 ssh 拿不到口令、连接一路挂到超时。
		const assets = ensureAskpassAssets(process.execPath, "win32", FORWARDER);
		expect(assets.scriptPath.endsWith(".exe")).toBe(true);
		expect(existsSync(assets.scriptPath)).toBe(true);
	});

	it.runIf(isWindows)("含空格的路径下转发器仍能正确往返", async () => {
		// ASTRAVIA_HOME 与临时目录都带空格：转发器必须按 argv 传参，不能拼命令行。
		resolver.mockResolvedValueOnce({ ok: true, value: "spaced-secret" });

		const { stdout } = await invoke("me@build-01's password: ");

		expect(stdout.trim()).toBe("spaced-secret");
	});
});
