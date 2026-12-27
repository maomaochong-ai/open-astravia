import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RuntimeToolDefinition } from "@astravia/runtime-core/kernel";
import {
	SessionExtensionComposition,
	SessionExtensionFunctionRegistry,
} from "@astravia/runtime-core/session-extensions";
import {
	createNodeHostSessionCommandEnvironment,
	createNodeSandboxCodingToolEnvironment,
	type ForegroundCommandOperations,
} from "@astravia/runtime-node/coding";
import { clearSessionGrants, getSandboxShellGrant, type NodeSandboxPlatform } from "@astravia/runtime-node/sandbox";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	CODING_AGENT_SANDBOX_AUTHORIZATION_FUNCTION,
	type CodingAgentSandboxAuthorizationDecision,
	type CodingAgentSandboxAuthorizationFunctionRequest,
} from "../../src/execution/sandbox/authorization-contract.js";
import {
	CODING_AGENT_SANDBOX_AUTHORIZATION_RUNTIME,
	createCodingAgentSandboxAuthorizationSessionExtension,
} from "../../src/execution/sandbox/authorization-session-extension.js";
import { createCodingAgentSandboxTools } from "../../src/execution/sandbox/tool-registrations.js";

const SESSION_ID = "sandbox-escalation-session";

/** 命令实际落到哪条执行路径、带没带网络：沙箱后端收到的就是这些。 */
interface CommandRun {
	readonly command: string;
	readonly path: "sandboxed" | "unsandboxed";
	readonly network: boolean;
}

interface Fixture {
	readonly bash: RuntimeToolDefinition;
	readonly runs: CommandRun[];
	readonly prompts: CodingAgentSandboxAuthorizationFunctionRequest[];
	run(input: Readonly<Record<string, unknown>>): ReturnType<RuntimeToolDefinition["execute"]>;
}

describe("sandbox command escalation", () => {
	let cwd: string;
	const disposals: Array<() => Promise<void> | void> = [];

	beforeEach(async () => {
		cwd = await mkdtemp(join(tmpdir(), "astravia-sandbox-escalation-"));
	});

	afterEach(async () => {
		clearSessionGrants(SESSION_ID);
		for (const dispose of disposals.splice(0).reverse()) await dispose();
		await rm(cwd, { recursive: true, force: true });
	});

	it("keeps commands offline unless they ask for network", async () => {
		const fixture = await createFixture({ decisions: [] });

		await fixture.run({ command: "curl -sI https://example.com" });

		expect(fixture.runs).toEqual([{ command: "curl -sI https://example.com", path: "sandboxed", network: false }]);
		expect(fixture.prompts).toEqual([]);
	});

	it("asks the user before a command gets network, showing the command, directory and reason", async () => {
		const fixture = await createFixture({ decisions: ["allow_once"] });

		await fixture.run({
			command: "bun install",
			sandbox_permissions: "network",
			justification: "Install the dependencies listed in package.json",
		});

		expect(fixture.prompts).toEqual([
			expect.objectContaining({
				sessionId: SESSION_ID,
				capability: "network",
				command: "bun install",
				cwd,
				justification: "Install the dependencies listed in package.json",
				sensitive: false,
			}),
		]);
		expect(fixture.runs).toEqual([{ command: "bun install", path: "sandboxed", network: true }]);
	});

	it("runs only that command with network when allowed once", async () => {
		const fixture = await createFixture({ decisions: ["allow_once", "deny"] });

		await fixture.run({ command: "git fetch", sandbox_permissions: "network", justification: "Fetch upstream" });
		await fixture.run({ command: "git status" });
		await expect(
			fixture.run({ command: "git pull", sandbox_permissions: "network", justification: "Pull upstream" }),
		).rejects.toThrow('The user denied sandbox escalation "network"');

		expect(fixture.runs).toEqual([
			{ command: "git fetch", path: "sandboxed", network: true },
			{ command: "git status", path: "sandboxed", network: false },
		]);
		expect(fixture.prompts).toHaveLength(2);
	});

	it("gives every later command network once the user allows it for the session", async () => {
		const fixture = await createFixture({ decisions: ["allow_session"] });

		await fixture.run({ command: "npm ci", sandbox_permissions: "network", justification: "Install packages" });
		await fixture.run({ command: "npm view left-pad version" });
		await fixture.run({ command: "git fetch", sandbox_permissions: "network", justification: "Fetch upstream" });

		expect(fixture.prompts).toHaveLength(1);
		expect(fixture.runs.map(({ network }) => network)).toEqual([true, true, true]);
	});

	it("fails a denied request without running the command in any form", async () => {
		const fixture = await createFixture({ decisions: ["deny"] });

		await expect(
			fixture.run({ command: "claude -p hi", sandbox_permissions: "unsandboxed", justification: "Ask Claude" }),
		).rejects.toThrow("It was not run. Do not retry it");

		expect(fixture.runs).toEqual([]);
	});

	it("runs an approved unsandboxed command on the full-access path", async () => {
		const fixture = await createFixture({ decisions: ["allow_once"] });

		await fixture.run({
			command: 'claude -p "summarize the diff"',
			sandbox_permissions: "unsandboxed",
			justification: "claude needs its keychain login",
		});

		expect(fixture.prompts).toEqual([
			expect.objectContaining({
				capability: "unsandboxed",
				command: 'claude -p "summarize the diff"',
				program: "claude",
				justification: "claude needs its keychain login",
				sensitive: false,
			}),
		]);
		expect(fixture.runs).toEqual([
			{ command: 'claude -p "summarize the diff"', path: "unsandboxed", network: false },
		]);
	});

	it("limits an unsandboxed session grant to the same program", async () => {
		const fixture = await createFixture({ decisions: ["allow_session", "allow_once"] });
		const unsandboxed = (command: string) =>
			fixture.run({ command, sandbox_permissions: "unsandboxed", justification: "needs credentials" });

		await unsandboxed("claude -p one");
		await unsandboxed("claude -p two");
		await unsandboxed("gh api /user");

		expect(fixture.prompts.map(({ command }) => command)).toEqual(["claude -p one", "gh api /user"]);
		expect(fixture.runs.map(({ path }) => path)).toEqual(["unsandboxed", "unsandboxed", "unsandboxed"]);
		await fixture.run({ command: "claude -p three" });
		expect(fixture.runs.at(-1)).toEqual({ command: "claude -p three", path: "sandboxed", network: false });
	});

	it("offers only a one-time approval when the command chains several programs", async () => {
		const fixture = await createFixture({ decisions: ["allow_session", "allow_once"] });
		const chained = "claude -p hi | tee answer.txt";

		await fixture.run({ command: chained, sandbox_permissions: "unsandboxed", justification: "needs login" });
		await fixture.run({ command: chained, sandbox_permissions: "unsandboxed", justification: "needs login" });

		expect(fixture.prompts.map(({ sensitive }) => sensitive)).toEqual([true, true]);
		expect(fixture.prompts[0]).not.toHaveProperty("program", expect.any(String));
	});

	it("refuses escalation when nobody can approve it", async () => {
		const fixture = await createFixture({ decisions: [], approver: "none" });

		await expect(
			fixture.run({ command: "bun install", sandbox_permissions: "network", justification: "Install" }),
		).rejects.toThrow("nobody can approve permission requests in this session");

		expect(fixture.runs).toEqual([]);
	});

	it("requires a justification the user can read", async () => {
		const fixture = await createFixture({ decisions: ["allow_once"] });

		await expect(fixture.run({ command: "bun install", sandbox_permissions: "network" })).rejects.toThrow(
			"sandbox_permissions requires a justification",
		);

		expect(fixture.prompts).toEqual([]);
		expect(fixture.runs).toEqual([]);
	});

	it("does not ask for network on Linux, whose sandbox already has it", async () => {
		const fixture = await createFixture({ decisions: [], platform: "linux" });

		await fixture.run({ command: "bun install", sandbox_permissions: "network", justification: "Install" });

		expect(fixture.prompts).toEqual([]);
		expect(fixture.runs).toEqual([{ command: "bun install", path: "sandboxed", network: false }]);
	});

	it("offers the same command tool schema in sandbox and full-access sessions", async () => {
		const fixture = await createFixture({ decisions: [] });
		const fullAccess = createNodeHostSessionCommandEnvironment({
			cwd,
			resolveShell: () => ({ executable: "/bin/sh", args: ["-c"] }),
		});
		disposals.push(() => fullAccess.dispose());
		const fullAccessToolName = process.platform === "win32" ? "shell" : "bash";
		const fullAccessBash = fullAccess.registrations.find(({ tool }) => tool.name === fullAccessToolName)?.tool;

		expect(fullAccessBash?.inputSchema).toEqual(fixture.bash.inputSchema);
		expect(fixture.bash.inputSchema).toMatchObject({
			properties: { sandbox_permissions: expect.any(Object), justification: expect.any(Object) },
		});
	});

	describe("network block hint", () => {
		const offlineCurl = (run: CommandRun) =>
			run.network
				? { output: "HTTP/2 200", exitCode: 0 }
				: { output: "curl: (6) Could not resolve host: example.com", exitCode: 6 };

		it("tells the model it can retry with network when the sandbox blocked it", async () => {
			const fixture = await createFixture({ decisions: [], respond: offlineCurl });

			const failure = fixture.run({ command: "curl -sI https://example.com" });

			await expect(failure).rejects.toThrow("Could not resolve host");
			await expect(failure).rejects.toThrow('<sandbox-hint reason="network-blocked">');
			await expect(failure).rejects.toThrow('sandbox_permissions: "network"');
			expect(fixture.prompts).toEqual([]);
			expect(fixture.runs).toHaveLength(1);
		});

		it("adds no hint when the failure has nothing to do with the network", async () => {
			const fixture = await createFixture({
				decisions: [],
				respond: () => ({ output: "curl: (7) Failed to connect to localhost port 3000", exitCode: 7 }),
			});

			const failure = fixture.run({ command: "curl -s http://localhost:3000" });

			await expect(failure).rejects.toThrow("Failed to connect to localhost port 3000");
			await expect(failure).rejects.not.toThrow("sandbox-hint");
		});

		it("adds no hint once the command already has network", async () => {
			const fixture = await createFixture({
				decisions: ["allow_once"],
				respond: () => ({ output: "curl: (6) Could not resolve host: no-such-host.invalid", exitCode: 6 }),
			});

			const failure = fixture.run({
				command: "curl -sI https://no-such-host.invalid",
				sandbox_permissions: "network",
				justification: "Check the host",
			});

			await expect(failure).rejects.toThrow("Could not resolve host");
			await expect(failure).rejects.not.toThrow("sandbox-hint");
		});

		it("adds no hint on Linux, whose sandbox does not block the network", async () => {
			const fixture = await createFixture({ decisions: [], platform: "linux", respond: offlineCurl });

			await expect(fixture.run({ command: "curl -sI https://example.com" })).rejects.not.toThrow("sandbox-hint");
		});
	});

	async function createFixture(options: {
		readonly decisions: readonly CodingAgentSandboxAuthorizationDecision[];
		readonly platform?: NodeSandboxPlatform;
		readonly approver?: "user" | "none";
		/** 命令的输出与退出码；缺省为成功输出 ok。 */
		readonly respond?: (run: CommandRun) => { readonly output: string; readonly exitCode: number };
	}): Promise<Fixture> {
		const runs: CommandRun[] = [];
		const prompts: CodingAgentSandboxAuthorizationFunctionRequest[] = [];
		const decisions = [...options.decisions];
		const recordRun =
			(path: CommandRun["path"]): ForegroundCommandOperations["exec"] =>
			async (command, commandCwd, execOptions) => {
				const run = { command, path, network: getSandboxShellGrant(commandCwd)?.escalation === "network" };
				runs.push(run);
				const { output, exitCode } = options.respond?.(run) ?? { output: "ok", exitCode: 0 };
				execOptions.onData(Buffer.from(output));
				return { exitCode };
			};

		const functions = new SessionExtensionFunctionRegistry();
		disposals.push(() => functions.close());
		if (options.approver !== "none") {
			functions.register(CODING_AGENT_SANDBOX_AUTHORIZATION_FUNCTION, async (request) => {
				prompts.push(request);
				const decision = decisions.shift();
				if (!decision) throw new Error(`Unexpected sandbox prompt for ${request.capability}`);
				return decision;
			});
		}
		let nextRequestId = 0;
		const composition = await SessionExtensionComposition.create({
			createId: () => `request-${++nextRequestId}`,
			functions,
			definitions: [createCodingAgentSandboxAuthorizationSessionExtension()],
		});
		disposals.push(() => composition.dispose());

		const sandboxTools = createCodingAgentSandboxTools({
			cwd,
			authorization: composition.services.require(CODING_AGENT_SANDBOX_AUTHORIZATION_RUNTIME),
			getSessionId: () => SESSION_ID,
			environment: {
				createToolSet: () =>
					createNodeSandboxCodingToolEnvironment({
						cwd,
						platform: options.platform ?? "darwin",
						commandOperations: { exec: recordRun("sandboxed") },
						unsandboxedCommandOperations: { exec: recordRun("unsandboxed") },
						editPathPolicy: { getRejectionReason: () => undefined },
						writePathPolicy: { getRejectionReason: () => undefined },
					}),
			},
		});
		const bash = sandboxTools?.registrations.find(({ tool }) => tool.name === "bash")?.tool;
		if (!bash) throw new Error("Sandbox bash tool is unavailable");
		return {
			bash,
			runs,
			prompts,
			run: (input) =>
				bash.execute({
					sessionId: SESSION_ID,
					turnId: "turn-1",
					toolCallId: `call-${runs.length}`,
					input,
					signal: new AbortController().signal,
				}),
		};
	}
});
