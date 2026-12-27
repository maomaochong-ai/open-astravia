import { existsSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ForegroundCommandOperations } from "@astravia/runtime-tools";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nodeSessionResultDirectories } from "../../host/result-artifact-storage.js";
import { createNodeSandboxHost } from "../node-sandbox-host.js";
import { runWithSandboxShellGrant } from "../sandbox-permissions.js";
import type { NodeSandboxScope } from "./contracts.js";
import { createMacosSeatbeltCommandOperations } from "./macos-seatbelt.js";

const canRunSeatbelt = process.platform === "darwin" && existsSync("/usr/bin/sandbox-exec");

async function listen(): Promise<{ readonly server: Server; readonly port: number }> {
	const server = createServer((_request, response) => response.end("pong"));
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("expected a TCP address");
	return { server, port: address.port };
}

describe.skipIf(!canRunSeatbelt)("macOS seatbelt command sandbox", () => {
	let home: string;
	let cwd: string;
	const servers: Server[] = [];

	beforeEach(async () => {
		home = await realpath(await mkdtemp(join(tmpdir(), "astravia-seatbelt-home-")));
		cwd = join(home, "project");
		await mkdir(cwd);
		vi.stubEnv("HOME", home);
		vi.stubEnv("ASTRAVIA_HOME", "");
		vi.stubEnv("ASTRAVIA_CONFIG_DIR", "");
		vi.stubEnv("ASTRAVIA_ACTION_RPC_ENDPOINT_FILE", "");
	});

	afterEach(async () => {
		vi.unstubAllEnvs();
		for (const server of servers.splice(0)) server.close();
		await rm(home, { recursive: true, force: true });
	});

	async function run(
		command: string,
		scope?: NodeSandboxScope,
		operations: ForegroundCommandOperations = createMacosSeatbeltCommandOperations({
			resolveShell: () => ({ executable: "/bin/sh", args: ["-c"] }),
			...(scope ? { scope } : {}),
		}),
	): Promise<{ readonly output: string; readonly exitCode: number | null }> {
		let output = "";
		const { exitCode } = await operations.exec(command, cwd, {
			onData: (chunk) => {
				output += chunk.toString();
			},
			env: { PATH: process.env.PATH, ASTRAVIA_CLI_APP_PATH: process.execPath },
		});
		return { output, exitCode };
	}

	it("lets astravia action reach the running action server and nothing else on loopback", async () => {
		const actionServer = await listen();
		const otherServer = await listen();
		servers.push(actionServer.server, otherServer.server);
		await mkdir(join(home, ".astravia"));
		await writeFile(
			join(home, ".astravia", "action-server.json"),
			JSON.stringify({ transport: "http", url: `http://127.0.0.1:${actionServer.port}`, token: "token" }),
		);
		await writeFile(join(home, ".astravia", "auth.json"), "secret");

		const endpoint = await run('cat "$ASTRAVIA_ACTION_RPC_ENDPOINT_FILE"');
		const action = await run(`curl -s --max-time 3 http://127.0.0.1:${actionServer.port}/`);
		const other = await run(`curl -s --max-time 3 http://127.0.0.1:${otherServer.port}/`);
		const secret = await run(`cat "${join(home, ".astravia", "auth.json")}"`);

		expect(endpoint).toMatchObject({ exitCode: 0, output: expect.stringContaining(`${actionServer.port}`) });
		expect(action).toEqual({ exitCode: 0, output: "pong" });
		expect(other.exitCode).not.toBe(0);
		expect(secret).toMatchObject({ exitCode: 1, output: expect.stringContaining("Operation not permitted") });
	});

	it("opens the network only for a command granted network, and keeps file restrictions", async () => {
		const server = await listen();
		servers.push(server.server);
		await mkdir(join(home, ".ssh"));
		await writeFile(join(home, ".ssh", "id_ed25519"), "secret");
		const withNetwork = <T>(callback: () => Promise<T>) =>
			runWithSandboxShellGrant(cwd, { allowReadRoots: [], allowWriteRoots: [], escalation: "network" }, callback);
		const fetchServer = `curl -s --max-time 3 http://127.0.0.1:${server.port}/`;

		const offline = await run(fetchServer);
		const online = await withNetwork(() => run(fetchServer));
		const secret = await withNetwork(() => run(`cat "${join(home, ".ssh", "id_ed25519")}"`));
		const deniedWrite = await withNetwork(() => run(`touch "${join(home, ".ssh", "authorized_keys")}"`));

		expect(offline.exitCode).not.toBe(0);
		expect(online).toEqual({ exitCode: 0, output: "pong" });
		expect(secret).toMatchObject({ exitCode: 1, output: expect.stringContaining("Operation not permitted") });
		expect(deniedWrite).toMatchObject({ exitCode: 1, output: expect.stringContaining("Operation not permitted") });
	});

	it("keeps the user's git identity although HOME is an empty per-call directory", async () => {
		await writeFile(join(home, ".gitconfig"), "[user]\n\temail = sandbox@example.com\n");

		const result = await run('test ! -e "$HOME/.gitconfig" && git config --global user.email');

		expect(result).toMatchObject({ exitCode: 0, output: expect.stringContaining("sandbox@example.com") });
	});

	it("writes only inside the narrowed roots, read on every command, and never in the rest of the working directory", async () => {
		// The test directory lives under the system temp directory, which stays writable; move it aside.
		await mkdir(join(home, "systmp"));
		vi.stubEnv("TMPDIR", join(home, "systmp"));
		await mkdir(join(cwd, "claimed"));
		let roots = [join(cwd, "claimed"), join(cwd, "new.txt")];
		const scope: NodeSandboxScope = { writableRoots: () => roots };

		const inside = await run('echo a > claimed/a.txt && echo b > new.txt && echo t > "$TMPDIR/t"', scope);
		const outside = await run("echo c > other.txt", scope);
		roots = [];
		const released = await run("echo d > claimed/d.txt", scope);

		expect(inside.exitCode).toBe(0);
		expect(existsSync(join(cwd, "claimed", "a.txt")) && existsSync(join(cwd, "new.txt"))).toBe(true);
		expect(outside).toMatchObject({ exitCode: 1, output: expect.stringContaining("Operation not permitted") });
		expect(existsSync(join(cwd, "other.txt"))).toBe(false);
		expect(released.exitCode).not.toBe(0);
		expect(existsSync(join(cwd, "claimed", "d.txt"))).toBe(false);
	});

	it("shows read-only paths at their place under the sandbox home, even sensitive ones, and refuses writes to them", async () => {
		await mkdir(join(home, ".tool-login"));
		await writeFile(join(home, ".tool-login", "token"), "logged-in");
		await mkdir(join(home, ".ssh"));
		await writeFile(join(home, ".ssh", "config"), "Host x");
		const scope: NodeSandboxScope = { readOnlyPaths: ["~/.tool-login", join(home, ".ssh", "config")] };

		const read = await run('cat "$HOME/.tool-login/token" && cat "$HOME/.ssh/config"', scope);
		const write = await run(`echo x > "${join(home, ".tool-login", "token")}"`, scope);
		const ungranted = await run('cat "$HOME/.tool-login/token"');

		expect(read).toEqual({ exitCode: 0, output: "logged-inHost x" });
		expect(write).toMatchObject({ exitCode: 1, output: expect.stringContaining("Operation not permitted") });
		expect(ungranted.exitCode).not.toBe(0);
	});

	it("lets commands read this session's large results and nothing else in the agent directory", async () => {
		const agentDir = join(home, ".astravia", "agent");
		const [own, other] = ["own", "other"].map((id) => nodeSessionResultDirectories(agentDir, id)[1] ?? "");
		for (const directory of [own, other]) {
			await mkdir(directory, { recursive: true });
			await writeFile(join(directory, "result.json"), "complete");
		}
		await writeFile(join(agentDir, "auth.json"), "secret");
		const operations = createNodeSandboxHost({
			platform: "darwin",
			resolveShell: () => ({ executable: "/bin/sh", args: ["-c"] }),
			sessionResultDirectories: nodeSessionResultDirectories(agentDir, "own"),
		})?.commandOperations;

		expect(await run(`cat "${own}/result.json"`, undefined, operations)).toEqual({ exitCode: 0, output: "complete" });
		for (const command of [
			`cat "${other}/result.json"`,
			`cat "${agentDir}/auth.json"`,
			`echo x > "${own}/result.json"`,
		]) {
			expect(await run(command, undefined, operations)).toMatchObject({
				exitCode: 1,
				output: expect.stringContaining("Operation not permitted"),
			});
		}
	});

	it("lets SQLite write its database and side files in an allowed folder, and nothing beside it", async () => {
		// Temp directories are always writable in the sandbox, so this one has to live elsewhere.
		const data = await realpath(await mkdtemp(join(process.cwd(), "node_modules", ".astravia-seatbelt-")));
		try {
			const [memory, other] = [join(data, "memory"), join(data, "other")];
			await mkdir(memory);
			await mkdir(other);
			const write = (directory: string) =>
				runWithSandboxShellGrant(cwd, { allowReadRoots: [memory], allowWriteRoots: [memory] }, () =>
					run(
						`/usr/bin/sqlite3 "${directory}/m.db" "pragma journal_mode=wal; create table t(x); select 'saved';"`,
					),
				);

			expect(await write(memory)).toEqual({ exitCode: 0, output: "wal\nsaved\n" });
			expect((await write(other)).exitCode).not.toBe(0);
			expect(existsSync(join(other, "m.db"))).toBe(false);
		} finally {
			await rm(data, { recursive: true, force: true });
		}
	});
});
