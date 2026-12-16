import { type AddressInfo, createServer, type Server } from "node:net";
import { describe, expect, it, vi } from "vitest";
import { SshOperationAbortedError, SshRemoteCommandError, SshTransportError } from "./errors.js";
import type {
	SshChannelInvocation,
	SshProcessInvocation,
	SshProcessResult,
	SshProcessRunner,
} from "./process-runner.js";
import { buildKillCommand, buildRemoteCommand, buildWriteFileCommand } from "./remote-command.js";
import { SshConnection } from "./ssh-connection.js";
import type { SshHost } from "./ssh-host.js";
import { unwrapLoginShellCommand } from "./testing.js";

const host: SshHost = { id: "build-01", label: "构建机", target: "build", source: "manual" };

function encode(text: string): Uint8Array {
	return new TextEncoder().encode(text);
}

function ok(stdout: string): SshProcessResult {
	return { exitCode: 0, stdout: encode(stdout), stderr: "", aborted: false };
}

/** 这次调用真正要远端 `/bin/sh` 执行的命令行。 */
function commandOf(invocation: SshProcessInvocation): string {
	return unwrapLoginShellCommand(String(invocation.argv.at(-1)));
}

/** 按远端命令内容依次应答，并记录每次调用，便于断言真正发出去的是什么。 */
function createRunner(reply: (remoteCommand: string) => SshProcessResult): {
	runner: SshProcessRunner;
	calls: SshProcessInvocation[];
} {
	const calls: SshProcessInvocation[] = [];
	const runner: SshProcessRunner = {
		run: async (invocation) => {
			calls.push(invocation);
			return reply(commandOf(invocation));
		},
	};
	return { runner, calls };
}

function connect(reply: (remoteCommand: string) => SshProcessResult) {
	const { runner, calls } = createRunner(reply);
	return { connection: new SshConnection(host, { runner, controlPath: "/tmp/cp" }), calls };
}

describe("远端平台探测", () => {
	it("Linux 用 GNU stat，macOS 用 BSD stat", async () => {
		const linux = connect(() => ok("Linux\nx86_64\n"));
		await expect(linux.connection.probePlatform()).resolves.toMatchObject({
			os: "Linux",
			arch: "x86_64",
			statFlavor: "gnu",
		});

		const mac = connect(() => ok("Darwin\narm64\n"));
		await expect(mac.connection.probePlatform()).resolves.toMatchObject({ statFlavor: "bsd" });
	});

	it("结果缓存，不会每次操作都多一次往返", async () => {
		const { connection, calls } = connect(() => ok("Linux\nx86_64\n"));
		await connection.probePlatform();
		await connection.probePlatform();
		expect(calls).toHaveLength(1);
	});
});

describe("远端文件读写", () => {
	it("读文件走原始字节，不经登录 shell——profile 的输出会混进文件内容", async () => {
		const { connection, calls } = connect(() => ok("file body"));
		await expect(connection.readFile("/srv/a.txt")).resolves.toEqual(encode("file body"));
		const remoteCommand = commandOf(calls[0]);
		expect(remoteCommand).toBe("cat -- '/srv/a.txt'");
		expect(remoteCommand).not.toContain("SHELL");
	});

	it("写文件先写同目录临时文件再 mv，内容走 stdin 而不是命令行", async () => {
		const { connection, calls } = connect(() => ok(""));
		await connection.writeFile("/srv/a.txt", encode("hello"));
		const remoteCommand = commandOf(calls[0]);
		expect(remoteCommand).toBe(
			buildWriteFileCommand("/srv/a.txt", remoteCommand.match(/\.astravia-tmp-[a-z0-9]+/)?.[0] ?? ""),
		);
		expect(calls[0].stdin).toEqual(encode("hello"));
	});

	it("读一个不存在的文件，报的是远端命令失败而不是传输故障", async () => {
		const { connection } = connect(() => ({
			exitCode: 1,
			stdout: new Uint8Array(),
			stderr: "cat: /srv/x: No such file or directory",
			aborted: false,
		}));
		await expect(connection.readFile("/srv/x")).rejects.toBeInstanceOf(SshRemoteCommandError);
	});
});

describe("目录列举", () => {
	it("解析出类型、大小与修改时间，并去掉 find 的 ./ 前缀", async () => {
		const { connection } = connect((remoteCommand) =>
			remoteCommand.includes("uname")
				? ok("Linux\nx86_64\n")
				: ok("directory\t4096\t1700000000\t./src\nregular file\t12\t1700000001\t./a b.txt\n"),
		);
		await expect(connection.listDirectory("/srv")).resolves.toEqual([
			{ name: "src", kind: "directory", sizeBytes: 4096, modifiedAtSeconds: 1700000000 },
			{ name: "a b.txt", kind: "file", sizeBytes: 12, modifiedAtSeconds: 1700000001 },
		]);
	});

	it("路径不存在时 stat 返回 null——这是远端给出的答复", async () => {
		const { connection } = connect((remoteCommand) =>
			remoteCommand.includes("uname") ? ok("Linux\nx86_64\n") : ok(""),
		);
		await expect(connection.stat("/srv/missing")).resolves.toBeNull();
	});
});

describe("失败分类（设计记录 0124 执行边界）", () => {
	it("ssh 退出 255 判为传输故障，判定是 unverifiable 而不是 exited", async () => {
		const { connection } = connect(() => ({
			exitCode: 255,
			stdout: new Uint8Array(),
			stderr: "ssh: connect to host build port 22: Connection refused",
			aborted: false,
		}));
		const error = await connection.readFile("/srv/a").catch((e: unknown) => e);
		expect(error).toBeInstanceOf(SshTransportError);
		expect((error as SshTransportError).verdict).toBe("unverifiable");
	});

	it("Windows 上 ssh 以 -1 退出（Node 报成 4294967295）同样是传输故障", async () => {
		// 远端命令的退出码只能落在 0–255，这个值只可能是本机 ssh 自己给的。
		const { connection } = connect(() => ({
			exitCode: 4294967295,
			stdout: new Uint8Array(),
			stderr: "Read from remote host 192.0.2.10: Unknown error",
			aborted: false,
		}));
		const error = await connection.probePlatform().catch((e: unknown) => e);
		expect(error).toBeInstanceOf(SshTransportError);
		expect((error as Error).message).toMatch(/^Cannot reach 构建机: Read from remote host/);
	});

	it("askpass 起不来时，报错点名是密码提示程序的问题", async () => {
		// 现场：Windows 上 SSH_ASKPASS 指向 shell 脚本，ssh 只打 CreateProcessW 错误码，
		// 用户看到的是「密码明明是错的/对的」两难，而真正的原因与口令无关。
		const stderr = [
			"CreateProcessW failed error:193",
			"ssh_askpass: posix_spawnp: Unknown error",
			"admin123@192.168.50.50: Permission denied (publickey,password).",
		].join("\r\n");
		const runner: SshProcessRunner = {
			run: async () => ({ exitCode: 255, stdout: new Uint8Array(), stderr, aborted: false }),
		};
		const connection = new SshConnection(host, {
			runner,
			env: { SSH_ASKPASS: "C:\\Users\\me\\.astravia\\ssh\\askpass.sh" },
		});

		const error = await connection.probePlatform().catch((e: unknown) => e);

		expect(error).toBeInstanceOf(SshTransportError);
		const message = (error as Error).message;
		expect(message).toContain("cannot start the password prompt helper");
		expect(message).toContain("askpass.sh");
		// 分类不受影响：仍然是 unverifiable，不能因为多了一句归因就当成远端答复。
		expect((error as SshTransportError).verdict).toBe("unverifiable");
	});

	it("取消同样是 unverifiable：远端可能已经执行完了", async () => {
		const { connection } = connect(() => ({
			exitCode: null,
			stdout: new Uint8Array(),
			stderr: "",
			aborted: true,
		}));
		const error = await connection.exec("make").catch((e: unknown) => e);
		expect(error).toBeInstanceOf(SshOperationAbortedError);
		expect((error as SshOperationAbortedError).verdict).toBe("unverifiable");
	});

	it("超时与取消分得开，调用方才能告诉模型「跑太久了」而不是「被取消了」", async () => {
		const { connection } = connect((remoteCommand) =>
			remoteCommand.includes("uname")
				? ok("Linux\nx86_64\n")
				: { exitCode: null, stdout: new Uint8Array(), stderr: "", aborted: true, timedOut: true },
		);
		const error = await connection.exec("make").catch((e: unknown) => e);
		expect((error as SshOperationAbortedError).reason).toBe("timeout");
	});

	it("取消的那一刻就去远端杀进程组，不等本地 ssh 自己退出", async () => {
		// 没有 pty，关通道不会让远端进程结束；而远端进程攥着 stdout 时，本地 ssh 也未必退得出来。
		const calls: SshProcessInvocation[] = [];
		const controller = new AbortController();
		const runner: SshProcessRunner = {
			run: (invocation) => {
				calls.push(invocation);
				const remoteCommand = commandOf(invocation);
				if (remoteCommand.includes("uname")) return Promise.resolve(ok("Linux\nx86_64\n"));
				if (!remoteCommand.includes("npm run dev")) return Promise.resolve(ok(""));
				// 用户命令一直不结束，直到被掐断。
				return new Promise((resolve) => {
					invocation.signal?.addEventListener("abort", () =>
						resolve({ exitCode: null, stdout: new Uint8Array(), stderr: "", aborted: true }),
					);
				});
			},
		};
		const connection = new SshConnection(host, { runner, controlPath: "/tmp/cp" });

		const pending = connection.exec("npm run dev", { signal: controller.signal }).catch((e: unknown) => e);
		await vi.waitFor(() => expect(calls).toHaveLength(2));
		controller.abort();

		const error = await pending;
		expect(error).toBeInstanceOf(SshOperationAbortedError);
		expect((error as SshOperationAbortedError).reason).toBe("aborted");
		const commands = calls.map((call) => commandOf(call));
		const token = commands[1].match(/astravia-exec-[0-9a-f]+/)?.[0] ?? "";
		expect(commands[2]).toBe(buildKillCommand(token));
	});

	it("超时由连接自己计时，到点同样先杀远端再报超时", async () => {
		const calls: string[] = [];
		const runner: SshProcessRunner = {
			run: (invocation) => {
				const remoteCommand = commandOf(invocation);
				calls.push(remoteCommand);
				if (remoteCommand.includes("uname")) return Promise.resolve(ok("Linux\nx86_64\n"));
				if (!remoteCommand.includes("sleep 999")) return Promise.resolve(ok(""));
				return new Promise((resolve) => {
					invocation.signal?.addEventListener("abort", () =>
						resolve({ exitCode: null, stdout: new Uint8Array(), stderr: "", aborted: true }),
					);
				});
			},
		};
		const connection = new SshConnection(host, { runner, controlPath: "/tmp/cp" });

		const error = await connection.exec("sleep 999", { timeoutMs: 30 }).catch((e: unknown) => e);

		expect((error as SshOperationAbortedError).reason).toBe("timeout");
		expect(calls.some((command) => command.includes("kill -TERM"))).toBe(true);
	});

	it("本地 ssh 被外部杀掉时不报成功：远端命令的结局不可知", async () => {
		const { connection } = connect((remoteCommand) =>
			remoteCommand.includes("uname")
				? ok("Linux\nx86_64\n")
				: { exitCode: null, stdout: new Uint8Array(), stderr: "", aborted: false },
		);
		await expect(connection.exec("make")).rejects.toBeInstanceOf(SshTransportError);
	});

	it("命令返回非零是 exited——远端确实回答了", async () => {
		const { connection } = connect(() => ({
			exitCode: 2,
			stdout: new Uint8Array(),
			stderr: "boom",
			aborted: false,
		}));
		const error = await connection.makeDirectory("/srv/x").catch((e: unknown) => e);
		expect(error).toBeInstanceOf(SshRemoteCommandError);
		expect((error as SshRemoteCommandError).verdict).toBe("exited");
		expect((error as SshRemoteCommandError).exitCode).toBe(2);
	});
});

describe("用户命令执行", () => {
	it("先建立连接再跑命令：认证不能受调用方那条短超时的约束", async () => {
		// 口令、2FA 和指纹确认只发生在第一条命令上。若它跟着「这条命令该跑多久」的
		// 超时走，用户还在输密码时 ssh 就被杀了，表现为输完密码却提示连接失败。
		const { connection, calls } = connect((remoteCommand) =>
			remoteCommand.includes("uname") ? ok("Linux\nx86_64\n") : ok(""),
		);

		await connection.exec("npm test", { timeoutMs: 1_000 });

		expect(commandOf(calls[0])).toContain("uname");
		expect(calls[0].timeoutMs).toBeGreaterThan(60_000);
	});

	it("带工作目录与流式输出，退出码原样返回而不抛", async () => {
		const onStdout = vi.fn();
		const { connection, calls } = connect((remoteCommand) =>
			// 第一条命令是建立连接的平台探测；用户命令才是被测的那一条。
			remoteCommand.includes("uname")
				? ok("Linux\nx86_64\n")
				: { exitCode: 1, stdout: encode("test failed"), stderr: "", aborted: false },
		);
		await expect(connection.exec("npm test", { cwd: "/srv/app", onStdout })).resolves.toMatchObject({
			exitCode: 1,
		});
		// 引用语义由 remote-command 的测试守住，这里只证明 cwd 确实被透传下去。
		const userCommand = calls.map((call) => commandOf(call)).at(-1);
		const processToken = userCommand?.match(/astravia-exec-[0-9a-f]+/)?.[0];
		expect(userCommand).toBe(buildRemoteCommand("npm test", { cwd: "/srv/app", processToken }));
	});
});

describe("远端端口与进程", () => {
	it("ssh exec 路径下多问一次 ps 补上启动时间，22 照样列出但标成敏感", async () => {
		const { connection, calls } = connect((command) => {
			if (command.startsWith("uname")) return ok("Linux\nx86_64\n");
			if (command.includes("@astravia-listeners")) {
				return ok(
					[
						"@astravia-listeners ss",
						'LISTEN 0 511 127.0.0.1:3000 0.0.0.0:* users:(("node",pid=1234,fd=23))',
						'LISTEN 0 128 0.0.0.0:22 0.0.0.0:* users:(("sshd",pid=800,fd=3))',
					].join("\n"),
				);
			}
			if (command.includes("ps -o pid=")) return ok("1234 00:10 node server.js\n");
			return ok("");
		});

		const scan = await connection.listListeningPorts();

		// 一次 ps 问完所有 pid，不按端口逐个往返。
		expect(calls.filter((call) => commandOf(call).includes("ps -o pid="))).toHaveLength(1);
		const app = scan.ports.find((port) => port.port === 3000);
		expect(app).toMatchObject({ command: "node server.js", sensitive: false });
		expect(app?.startedAt).toBeLessThanOrEqual(Date.now() - 10_000);
		expect(scan.ports.find((port) => port.port === 22)).toMatchObject({ sensitive: true, processName: "sshd" });
	});

	it("ps 失败只是少了时间，扫描本身照常返回", async () => {
		const { connection } = connect((command) => {
			if (command.startsWith("uname")) return ok("Linux\nx86_64\n");
			if (command.includes("@astravia-listeners")) {
				return ok(
					'@astravia-listeners ss\nLISTEN 0 511 127.0.0.1:3000 0.0.0.0:* users:(("node",pid=1234,fd=23))\n',
				);
			}
			return { exitCode: 127, stdout: encode(""), stderr: "ps: not found", aborted: false };
		});

		const scan = await connection.listListeningPorts();

		expect(scan.ports).toHaveLength(1);
		expect(scan.ports[0]).toMatchObject({ port: 3000, processName: "node", sensitive: false });
		expect(scan.ports[0]?.startedAt).toBeUndefined();
	});

	it("终止进程：退出、还活着、没权限三种结局分得开", async () => {
		const exited = connect(() => ok(""));
		await expect(exited.connection.terminateProcess(1234)).resolves.toEqual({ exited: true });
		expect(commandOf(exited.calls[0])).toContain("kill -s TERM 1234");

		const alive = connect(() => ({ exitCode: 3, stdout: encode(""), stderr: "", aborted: false }));
		await expect(alive.connection.terminateProcess(1234, { force: true })).resolves.toEqual({ exited: false });
		expect(commandOf(alive.calls[0])).toContain("kill -s KILL 1234");

		const denied = connect(() => ({
			exitCode: 1,
			stdout: encode(""),
			stderr: "kill: (800) - Operation not permitted",
			aborted: false,
		}));
		await expect(denied.connection.terminateProcess(800)).rejects.toThrow(/Operation not permitted/);
	});
});

describe("不复用连接时的端口转发", () => {
	/** 一个能开通道的执行器：`ssh -N` 被替换成 `behave` 描述的行为。 */
	function connectWithChannels(
		behave: (localPort: number) => { exited: Promise<{ exitCode: number | null; stderr: string }>; kill: () => void },
	) {
		const opened: SshChannelInvocation[] = [];
		const runner: SshProcessRunner = {
			run: async () => ok("Linux\nx86_64\n"),
			open: (invocation) => {
				opened.push(invocation);
				const spec = invocation.argv[invocation.argv.indexOf("-L") + 1] ?? "";
				const channel = behave(Number(spec.split(":")[0]));
				return { write: () => {}, end: () => {}, kill: channel.kill, exited: channel.exited };
			},
		};
		return { connection: new SshConnection(host, { runner }), opened };
	}

	async function freePort(): Promise<number> {
		const server = createServer();
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		const port = (server.address() as AddressInfo).port;
		await new Promise((resolve) => server.close(resolve));
		return port;
	}

	it("本机端口能连上即算建成；撤销时结束那个 ssh 进程", async () => {
		const localPort = await freePort();
		let server: Server | undefined;
		let finish: (exit: { exitCode: number | null; stderr: string }) => void = () => {};
		const { connection, opened } = connectWithChannels((port) => {
			// 模拟 ssh 认证花了一点时间才开始监听。
			setTimeout(() => {
				server = createServer((socket) => socket.destroy()).listen(port, "127.0.0.1");
			}, 150);
			return {
				exited: new Promise((resolve) => {
					finish = resolve;
				}),
				kill: () => {
					server?.close();
					finish({ exitCode: null, stderr: "" });
				},
			};
		});

		await connection.forwardPort(localPort, 3000);
		expect(opened).toHaveLength(1);
		// 同一条转发再要一次不会多起一个进程。
		await connection.forwardPort(localPort, 3000);
		expect(opened).toHaveLength(1);

		await connection.cancelPortForward(localPort, 3000);
		await connection.forwardPort(localPort, 3000);
		expect(opened).toHaveLength(2);
		await connection.cancelPortForward(localPort, 3000);
	});

	it("ssh 在转发建成前退出时，把它给的原因报出来", async () => {
		const localPort = await freePort();
		const { connection } = connectWithChannels(() => ({
			exited: Promise.resolve({
				exitCode: 255,
				stderr: "channel_setup_fwd_listener_tcpip: cannot listen to port\n",
			}),
			kill: () => {},
		}));

		const error = await connection.forwardPort(localPort, 3000).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(SshTransportError);
		expect((error as Error).message).toMatch(/cannot listen to port/);
	});
});

/**
 * 一个不是 ssh 的本机 POSIX 主机：argv 完全由子类决定。
 *
 * 本机 WSL 发行版走的就是这条路（设计记录 0169）——复用全部文件操作与命令执行，
 * 只把「怎么起一条到 /bin/sh 的路」换掉。
 */
class LocalPosixHost extends SshConnection {
	constructor(runner: SshProcessRunner) {
		super({ id: "local-posix", label: "本机 POSIX" }, { runner });
	}

	protected override buildArgv(remoteCommand: string): string[] {
		return ["local-posix", "--", "/bin/sh", "-c", remoteCommand];
	}
}

describe("传输扩展点", () => {
	it("重写 buildArgv 即可换传输，文件操作与命令执行原样复用", async () => {
		const { runner, calls } = createRunner((command) => ok(command.startsWith("cat ") ? "远端内容" : ""));
		const connection = new LocalPosixHost(runner);

		await expect(connection.readFile("/repo/a.txt")).resolves.toEqual(encode("远端内容"));
		await connection.exec("echo hi", { cwd: "/repo" });

		// 每次调用都走子类的 argv：没有 ssh、也没有登录 shell 包装。
		// （exec 会先探测平台，所以这里断言「全部」而不是固定条数。）
		expect(calls.length).toBeGreaterThanOrEqual(2);
		expect(new Set(calls.map((call) => call.argv[0]))).toEqual(new Set(["local-posix"]));
		expect(new Set(calls.map((call) => call.argv[2]))).toEqual(new Set(["/bin/sh"]));
	});

	it("cwd 仍然由共享的远端脚本负责，不需要传输自己处理", async () => {
		const { runner, calls } = createRunner(() => ok(""));
		await new LocalPosixHost(runner).exec("echo hi", { cwd: "/srv/app" });

		// 脚本在整条命令串里被二次引用，单引号会转义，所以只断言路径本身出现在 `cd` 之后。
		const command = commandOf(calls.at(-1) as SshProcessInvocation);
		expect(command).toContain("/srv/app");
		expect(command).toMatch(/cd .*\/srv\/app/);
	});

	it("非 ssh 主机上要 ssh 专有字段的操作明确报错，而不是拼出一条假命令", async () => {
		const { runner } = createRunner(() => ok(""));
		const connection = new SshConnection(
			{ id: "local-posix", label: "本机 POSIX" },
			{ runner, controlPath: "/tmp/cp" },
		);

		await expect(connection.forwardPort(5173, 5173)).rejects.toThrow(/is not an SSH host/);
	});
});

describe("askpass 轮次", () => {
	it("每条命令各自取一份增量环境变量，静态 env 保持不变", async () => {
		// askpass 靠轮次区分「同一轮认证的第二次追问」与「下一次连接」。轮次必须在 spawn
		// 之前算好——子进程环境一旦创建就不再受父进程影响。
		const { runner, calls } = createRunner(() => ok("Linux\nx86_64\n"));
		let round = 0;
		const connection = new SshConnection(host, {
			runner,
			controlPath: "/tmp/cp",
			env: { ASTRAVIA_ASKPASS_HOST: "build-01" },
			nextEnv: () => ({ ASTRAVIA_ASKPASS_ROUND: String(++round) }),
		});

		await connection.probePlatform();
		await connection.exec("echo hi");

		const rounds = calls.map((call) => call.env?.ASTRAVIA_ASKPASS_ROUND);
		expect(rounds).toEqual(["1", "2"]);
		// 静态 env 每条命令都在，不被轮次覆盖掉。
		expect(calls.every((call) => call.env?.ASTRAVIA_ASKPASS_HOST === "build-01")).toBe(true);
	});

	it("不给 nextEnv 时行为不变，沿用静态 env", async () => {
		const { runner, calls } = createRunner(() => ok("Linux\nx86_64\n"));
		const connection = new SshConnection(host, {
			runner,
			controlPath: "/tmp/cp",
			env: { ASTRAVIA_ASKPASS_HOST: "build-01" },
		});

		await connection.probePlatform();

		expect(calls[0]?.env).toEqual({ ASTRAVIA_ASKPASS_HOST: "build-01" });
	});
});

describe("冷启动自动初始化与并发合并（#157）", () => {
	function createFakeHelperRunner(options: {
		readonly helperBinaryPath: string;
		readonly digest: string;
		readonly failConnectCount?: number;
		readonly failHelperHandshakeCount?: number;
		readonly requireUpload?: boolean;
		readonly delayMs?: number;
	}) {
		const runCommands: string[] = [];
		const helperMethods: string[] = [];
		let connectFailuresLeft = options.failConnectCount ?? 0;
		let handshakeFailuresLeft = options.failHelperHandshakeCount ?? 0;
		let uploaded = options.requireUpload !== true;
		let openCount = 0;

		const runner: SshProcessRunner = {
			run: async (invocation) => {
				const remoteCommand = commandOf(invocation);
				runCommands.push(remoteCommand);
				if (options.delayMs) await new Promise((resolve) => setTimeout(resolve, options.delayMs));
				const reply = (result: SshProcessResult): SshProcessResult => {
					if (invocation.onStdout && result.stdout.byteLength > 0) invocation.onStdout(result.stdout);
					return result;
				};
				if (connectFailuresLeft > 0) {
					connectFailuresLeft -= 1;
					return reply({ exitCode: 255, stdout: new Uint8Array(), stderr: "Permission denied\n", aborted: false });
				}
				if (remoteCommand.includes("uname -s && uname -m")) return reply(ok("Linux\nx86_64\n"));
				if (remoteCommand.includes("HOME:?no home")) return reply(ok("/home/dev"));
				if (remoteCommand.includes("sha256sum")) {
					return reply(
						uploaded
							? ok(`${options.digest}  /home/dev/.cache/astravia/helper/1.1.0/astravia-ssh-helper\n`)
							: { exitCode: 1, stdout: new Uint8Array(), stderr: "", aborted: false },
					);
				}
				if (remoteCommand.includes("astravia-tmp-")) {
					uploaded = true;
					return reply(ok(""));
				}
				if (remoteCommand.startsWith("mkdir -p") || remoteCommand.includes("chmod 700")) {
					return reply(ok(""));
				}
				return reply(ok("regular file\t12\t1700000001\t./README.md\n"));
			},
			open: (invocation) => {
				openCount += 1;
				let finish: (exit: { exitCode: number | null; stderr: string }) => void = () => {};
				const exited = new Promise<{ exitCode: number | null; stderr: string }>((resolve) => {
					finish = resolve;
				});
				const failThisHandshake = handshakeFailuresLeft > 0;
				if (failThisHandshake) handshakeFailuresLeft -= 1;
				let buffer = "";
				return {
					write: (chunk) => {
						buffer += new TextDecoder().decode(chunk);
						let newline = buffer.indexOf("\n");
						while (newline !== -1) {
							const line = buffer.slice(0, newline);
							buffer = buffer.slice(newline + 1);
							if (failThisHandshake) {
								finish({ exitCode: 1, stderr: "helper crashed on startup" });
								return;
							}
							const req = JSON.parse(line) as { id: number; method: string; params?: { path?: string } };
							helperMethods.push(req.method);
							let result: unknown = {};
							if (req.method === "hello") {
								result = { protocolVersion: "1.1.0", os: "linux", arch: "amd64", home: "/home/dev" };
							} else if (req.method === "fs.stat") {
								result = {
									entry: {
										name: (req.params?.path ?? "").split("/").pop() ?? "file",
										kind: "file",
										size: 12,
										modifiedMs: 1700000001000,
									},
								};
							} else if (req.method === "fs.readDir") {
								result = {
									entries: [{ name: "README.md", kind: "file", size: 12, modifiedMs: 1700000001000 }],
								};
							}
							invocation.onStdout(encode(`${JSON.stringify({ id: req.id, result })}\n`));
							newline = buffer.indexOf("\n");
						}
					},
					end: () => finish({ exitCode: 0, stderr: "" }),
					kill: () => finish({ exitCode: null, stderr: "" }),
					exited,
				};
			},
		};

		return { runner, runCommands, helperMethods, getOpenCount: () => openCount };
	}

	it("并发 probePlatform 与 resolveHomeDirectory 只发起一次远端命令", async () => {
		const commands: string[] = [];
		const runner: SshProcessRunner = {
			run: async (invocation) => {
				const remoteCommand = commandOf(invocation);
				commands.push(remoteCommand);
				await new Promise((resolve) => setTimeout(resolve, 20));
				if (remoteCommand.includes("uname -s")) return ok("Linux\nx86_64\n");
				return ok("/home/dev");
			},
		};
		const connection = new SshConnection(host, { runner });

		const [p1, p2, p3, h1, h2] = await Promise.all([
			connection.probePlatform(),
			connection.probePlatform(),
			connection.probePlatform(),
			connection.resolveHomeDirectory(),
			connection.resolveHomeDirectory(),
		]);

		expect(p1).toEqual(p2);
		expect(p2).toEqual(p3);
		expect(h1).toBe("/home/dev");
		expect(h2).toBe("/home/dev");
		expect(commands.filter((cmd) => cmd.includes("uname -s"))).toHaveLength(1);
		expect(commands.filter((cmd) => cmd.includes("HOME:?no home"))).toHaveLength(1);
	});

	it("未先测试连接时，直接并发打开远程目录与 stat 自动拉起 helper 并全部复用单通道", async () => {
		const { createHash } = await import("node:crypto");
		const { mkdtempSync, writeFileSync } = await import("node:fs");
		const { tmpdir } = await import("node:os");
		const { join } = await import("node:path");
		const binaryPath = join(mkdtempSync(join(tmpdir(), "astravia-fake-helper-")), "astravia-ssh-helper");
		const payload = Buffer.from("fake-helper-binary");
		writeFileSync(binaryPath, payload);
		const digest = createHash("sha256").update(payload).digest("hex");

		// 不传 controlPath：模拟 Windows 上无 ControlMaster 的真实环境。
		const fake = createFakeHelperRunner({ helperBinaryPath: binaryPath, digest, delayMs: 15 });
		const connection = new SshConnection(host, {
			runner: fake.runner,
			helper: { resolveBinary: () => binaryPath },
		});

		const [entries, s1, s2, s3] = await Promise.all([
			connection.listDirectory("/srv/app"),
			connection.stat("/srv/app/AGENTS.md"),
			connection.stat("/srv/app/CLAUDE.md"),
			connection.stat("/srv/app/.astravia/skills"),
		]);

		expect(entries).toHaveLength(1);
		expect(s1?.name).toBe("AGENTS.md");
		expect(s2?.name).toBe("CLAUDE.md");
		expect(s3?.name).toBe("skills");
		// 所有目录列举和 stat 都应等 helper 就绪后经单通道完成，不走逐条 ssh exec。
		expect(fake.getOpenCount()).toBe(1);
		expect(fake.helperMethods).toContain("fs.readDir");
		expect(fake.helperMethods.filter((method) => method === "fs.stat")).toHaveLength(3);
		expect(fake.runCommands.filter((cmd) => cmd.includes("uname -s"))).toHaveLength(1);
		expect(fake.runCommands.some((cmd) => cmd.includes("find ") || cmd.includes("stat "))).toBe(false);
	});

	it("主机传输层不可达时直接报错，不会先吞错再走 ssh exec 发起第二次连接", async () => {
		const { mkdtempSync, writeFileSync } = await import("node:fs");
		const { tmpdir } = await import("node:os");
		const { join } = await import("node:path");
		const binaryPath = join(mkdtempSync(join(tmpdir(), "astravia-fake-helper-")), "astravia-ssh-helper");
		writeFileSync(binaryPath, "fake-helper");

		const fake = createFakeHelperRunner({
			helperBinaryPath: binaryPath,
			digest: "0".repeat(64),
			failConnectCount: 5,
		});
		const connection = new SshConnection(host, {
			runner: fake.runner,
			helper: { resolveBinary: () => binaryPath },
		});

		await expect(connection.listDirectory("/srv/app")).rejects.toBeInstanceOf(SshTransportError);
		// 只尝试一次建连，不会在 helper 失败后又跑一遍 probePlatform 弹第二次密码框。
		expect(fake.runCommands).toHaveLength(1);
	});

	it("helper 瞬时握手失败后不永久锁死，后续操作可重新建立 helper", async () => {
		const { createHash } = await import("node:crypto");
		const { mkdtempSync, writeFileSync } = await import("node:fs");
		const { tmpdir } = await import("node:os");
		const { join } = await import("node:path");
		const binaryPath = join(mkdtempSync(join(tmpdir(), "astravia-fake-helper-")), "astravia-ssh-helper");
		const payload = Buffer.from("fake-helper-retry");
		writeFileSync(binaryPath, payload);
		const digest = createHash("sha256").update(payload).digest("hex");

		const fake = createFakeHelperRunner({
			helperBinaryPath: binaryPath,
			digest,
			failHelperHandshakeCount: 1,
		});
		const connection = new SshConnection(host, {
			runner: fake.runner,
			helper: { resolveBinary: () => binaryPath },
		});

		// 第一次握手失败时自动降级到 ssh exec 仍能读出目录。
		await expect(connection.listDirectory("/srv/app")).resolves.toHaveLength(1);
		// 下一次操作应能重新连上 helper，而不是永远停在 ssh exec。
		await expect(connection.stat("/srv/app/README.md")).resolves.toMatchObject({ name: "README.md" });
		expect(fake.getOpenCount()).toBe(2);
		expect(fake.helperMethods).toContain("fs.stat");
	});

	it("远端尚未安装 helper 时，引导期上传直接走 ssh exec，不会与 viaHelper 互等死锁", async () => {
		const { createHash } = await import("node:crypto");
		const { mkdtempSync, writeFileSync } = await import("node:fs");
		const { tmpdir } = await import("node:os");
		const { join } = await import("node:path");
		const binaryPath = join(mkdtempSync(join(tmpdir(), "astravia-fake-helper-upload-")), "astravia-ssh-helper");
		const payload = Buffer.from("fake-helper-upload");
		writeFileSync(binaryPath, payload);
		const digest = createHash("sha256").update(payload).digest("hex");

		const fake = createFakeHelperRunner({ helperBinaryPath: binaryPath, digest, requireUpload: true });
		const connection = new SshConnection(host, {
			runner: fake.runner,
			helper: { resolveBinary: () => binaryPath },
		});

		await expect(connection.listDirectory("/srv/app")).resolves.toHaveLength(1);
		expect(fake.getOpenCount()).toBe(1);
		expect(fake.helperMethods).toContain("fs.readDir");
		expect(fake.runCommands.some((cmd) => cmd.startsWith("mkdir -p"))).toBe(true);
		expect(fake.runCommands.some((cmd) => cmd.includes("astravia-tmp-"))).toBe(true);
	});
});

describe("退出清理与连接销毁（#158）", () => {
	it("dispose 会立刻中止在途命令并杀掉已打开的 helper 与端口转发进程", async () => {
		let runAborted = false;
		let forwardKilled = false;
		let helperKilled = false;
		let helperFinish: (exit: { exitCode: number | null; stderr: string }) => void = () => {};
		let forwardFinish: (exit: { exitCode: number | null; stderr: string }) => void = () => {};
		let server: Server | undefined;

		const localPort = await new Promise<number>((resolve) => {
			const probe = createServer();
			probe.listen(0, "127.0.0.1", () => {
				const port = (probe.address() as AddressInfo).port;
				probe.close(() => resolve(port));
			});
		});

		const { createHash } = await import("node:crypto");
		const { mkdtempSync, writeFileSync } = await import("node:fs");
		const { tmpdir } = await import("node:os");
		const { join } = await import("node:path");
		const binaryPath = join(mkdtempSync(join(tmpdir(), "astravia-dispose-helper-")), "astravia-ssh-helper");
		const payload = Buffer.from("dispose-helper");
		writeFileSync(binaryPath, payload);
		const digest = createHash("sha256").update(payload).digest("hex");

		let holdCommand = false;
		const runner: SshProcessRunner = {
			run: (invocation) => {
				const remoteCommand = commandOf(invocation);
				const reply = (result: SshProcessResult): SshProcessResult => {
					if (invocation.onStdout && result.stdout.byteLength > 0) invocation.onStdout(result.stdout);
					return result;
				};
				if (holdCommand && remoteCommand.includes("sleep 999")) {
					return new Promise<SshProcessResult>((resolve) => {
						invocation.signal?.addEventListener(
							"abort",
							() => {
								runAborted = true;
								resolve({ exitCode: null, stdout: new Uint8Array(), stderr: "", aborted: true });
							},
							{ once: true },
						);
					});
				}
				if (remoteCommand.includes("uname -s")) return Promise.resolve(reply(ok("Linux\nx86_64\n")));
				if (remoteCommand.includes("HOME:?no home")) return Promise.resolve(reply(ok("/home/dev")));
				if (remoteCommand.includes("sha256sum")) {
					return Promise.resolve(
						reply(ok(`${digest}  /home/dev/.cache/astravia/helper/1.1.0/astravia-ssh-helper\n`)),
					);
				}
				return Promise.resolve(reply(ok("")));
			},
			open: (invocation) => {
				if (invocation.argv.includes("-N")) {
					server = createServer((socket) => socket.destroy()).listen(localPort, "127.0.0.1");
					return {
						write: () => {},
						end: () => {},
						kill: () => {
							forwardKilled = true;
							server?.close();
							forwardFinish({ exitCode: null, stderr: "" });
						},
						exited: new Promise((resolve) => {
							forwardFinish = resolve;
						}),
					};
				}
				let buffer = "";
				return {
					write: (chunk) => {
						buffer += new TextDecoder().decode(chunk);
						const newline = buffer.indexOf("\n");
						if (newline === -1) return;
						const req = JSON.parse(buffer.slice(0, newline)) as { id: number; method: string };
						buffer = buffer.slice(newline + 1);
						if (req.method === "hello") {
							invocation.onStdout(
								encode(
									`${JSON.stringify({ id: req.id, result: { protocolVersion: "1.1.0", os: "linux", arch: "amd64", home: "/home/dev" } })}\n`,
								),
							);
						}
					},
					end: () => {},
					kill: () => {
						helperKilled = true;
						helperFinish({ exitCode: null, stderr: "" });
					},
					exited: new Promise((resolve) => {
						helperFinish = resolve;
					}),
				};
			},
		};

		const connection = new SshConnection(host, {
			runner,
			helper: { resolveBinary: () => binaryPath },
		});

		await connection.helper();
		await connection.forwardPort(localPort, 3000);
		holdCommand = true;
		const inFlight = connection.exec("sleep 999");

		// 等 inFlight 进入 runner.run 之后触发销毁。
		await new Promise((resolve) => setTimeout(resolve, 10));
		connection.dispose();

		await expect(inFlight).rejects.toBeInstanceOf(SshOperationAbortedError);
		expect(runAborted).toBe(true);
		expect(helperKilled).toBe(true);
		expect(forwardKilled).toBe(true);
		server?.close();
	});
});
