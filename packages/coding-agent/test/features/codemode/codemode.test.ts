import {
	type ModelCallFrameCompositionContext,
	type RuntimeToolDefinition,
	ToolCallSupersededError,
} from "@astravia/runtime-core/kernel";
import { describe, expect, it } from "vitest";
import {
	CODEMODE_DESCRIPTION,
	CODEMODE_ONLY_GUIDANCE,
	CODEMODE_PREFER_GUIDANCE,
	CODEMODE_TOOL_NAME,
	type CodemodeToolDetails,
} from "../../../src/features/codemode/index.js";
import { isToolVisibleInPlanMode } from "../../../src/features/plan-mode/plan-mode-tool-policy.js";
import { DynamicContributionCatalog } from "../../../src/interception/contribution-catalog.js";
import type { CodingAgentToolInterceptor } from "../../../src/interception/tool/contracts.js";
import { wrapRuntimeToolsWithInterceptionPipeline } from "../../../src/interception/tool/pipeline.js";
import {
	CodingAgentModelCallFrameComposer,
	type CodingAgentModelCallFrameComposerOptions,
} from "../../../src/model-context/model-call-frame-composer.js";
import { CODEMODE_ONLY_GUIDELINE, CODEMODE_PREFER_GUIDELINE } from "../../../src/model-context/system-prompt-policy.js";
import { CODING_AGENT_MODEL_TOOL_ORDER } from "../../../src/tool-policy/model-tool-order.js";

const DEFERRED = "mcp__docs__lookup";

describe("codemode tool in the model call frame", () => {
	it("leaves the frame untouched while the experiment is off", async () => {
		const baseline = await compose({});
		const off = await compose({ readCodemodeLevel: () => "off" });

		expect([...off.frame.tools.keys()]).toEqual([...baseline.frame.tools.keys()]);
		expect(off.frame.tools.has(CODEMODE_TOOL_NAME)).toBe(false);
		expect(off.frame.instructions).toEqual(baseline.frame.instructions);
	});

	it("adds only the codemode tool when the experiment is on", async () => {
		const baseline = await compose({});
		const on = await compose({ readCodemodeLevel: () => "auto" });

		expect([...on.frame.tools.keys()]).toEqual([...baseline.frame.tools.keys(), CODEMODE_TOOL_NAME]);
		expect(on.frame.instructions).toEqual(baseline.frame.instructions);
		expect([...(on.frame.unlistedTools?.keys() ?? [])]).toEqual([...(baseline.frame.unlistedTools?.keys() ?? [])]);
		expect(on.frame.tools.get(CODEMODE_TOOL_NAME)?.description).toContain("tools.<name>");
	});

	it("lists the neutral description at auto and adds the scripting guidance at prefer, in the tool and the guidelines", async () => {
		const auto = await compose({ readCodemodeLevel: () => "auto" });
		const prefer = await compose({ readCodemodeLevel: () => "prefer" });
		const autoDescription = auto.frame.tools.get(CODEMODE_TOOL_NAME)?.description ?? "";
		const preferDescription = prefer.frame.tools.get(CODEMODE_TOOL_NAME)?.description ?? "";

		expect(autoDescription.startsWith(CODEMODE_DESCRIPTION)).toBe(true);
		expect(autoDescription).not.toContain(CODEMODE_PREFER_GUIDANCE);
		expect(preferDescription.startsWith(CODEMODE_DESCRIPTION)).toBe(true);
		expect(preferDescription).toContain(CODEMODE_PREFER_GUIDANCE);
		const promptText = (frame: typeof auto.frame) => frame.instructions.map((block) => block.content).join("\n");
		expect(promptText(auto.frame)).not.toContain(CODEMODE_PREFER_GUIDELINE);
		expect(promptText(prefer.frame)).toContain(CODEMODE_PREFER_GUIDELINE);
	});

	it("names the tools a script calls, without the prefix a provider may show, and sums MCP tools per server", async () => {
		const { frame } = await compose({ readCodemodeLevel: () => "auto" });
		const description = frame.tools.get(CODEMODE_TOOL_NAME)?.description ?? "";

		expect(description).toContain("Tools in scripts: tools.read.");
		expect(description).toContain('list a server with api("<server>"): mcp__docs (1).');
		expect(description).toContain("drop that prefix");
	});

	it("keeps the prefer guideline out of the prompt when the tool is not offered", async () => {
		const explicit = await compose({
			readCodemodeLevel: () => "prefer",
			resolveExtensionToolActivation: () => ({ mode: "explicit", toolNames: ["read"] }),
		});
		const text = explicit.frame.instructions.map((block) => block.content).join("\n");
		expect(explicit.frame.tools.has(CODEMODE_TOOL_NAME)).toBe(false);
		expect(text).not.toContain(CODEMODE_PREFER_GUIDELINE);
	});

	it("does not add it to an explicit tool list or for tools the session does not allow", async () => {
		const explicit = await compose({
			readCodemodeLevel: () => "auto",
			resolveExtensionToolActivation: () => ({ mode: "explicit", toolNames: ["read"] }),
		});
		const denied = await compose({
			readCodemodeLevel: () => "auto",
			allowsTool: (name) => name !== CODEMODE_TOOL_NAME,
		});

		expect(explicit.frame.tools.has(CODEMODE_TOOL_NAME)).toBe(false);
		expect(denied.frame.tools.has(CODEMODE_TOOL_NAME)).toBe(false);
	});

	it("offers only codemode at the script-only level and tells the model every call must be scripted", async () => {
		const auto = await compose({ readCodemodeLevel: () => "auto" });
		const only = await compose({ readCodemodeLevel: () => "only" });
		expect([...only.frame.tools.keys()]).toEqual([CODEMODE_TOOL_NAME]);
		expect(only.frame.tools.get(CODEMODE_TOOL_NAME)?.description).toContain(CODEMODE_ONLY_GUIDANCE);
		expect(only.frame.tools.get(CODEMODE_TOOL_NAME)?.description).not.toContain(CODEMODE_PREFER_GUIDANCE);
		const promptText = (frame: typeof auto.frame) => frame.instructions.map((block) => block.content).join("\n");
		expect(promptText(only.frame)).toContain(CODEMODE_ONLY_GUIDELINE);
		expect(promptText(auto.frame)).not.toContain(CODEMODE_ONLY_GUIDELINE);
		// The direct tools disappear from the frame, but scripts can still call them.
		const result = await runScript(only.frame.tools, `return await tools.read({ path: "a.txt" });`);
		expect(result.isError).toBe(false);
		expect(textOf(result)).toBe("read:a.txt");
	});

	it("is visible in plan mode", () => {
		expect(isToolVisibleInPlanMode(CODEMODE_TOOL_NAME)).toBe(true);
	});
});

describe("codemode scripts", () => {
	it("calls a deferred tool without loading it", async () => {
		let runs = 0;
		const lookup = async () => {
			runs += 1;
			return { content: [{ type: "text" as const, text: "page body" }] };
		};
		const { frame, loaded } = await compose({ readCodemodeLevel: () => "auto" }, { lookup });

		const result = await runScript(frame.tools, `return await tools.${DEFERRED}({ query: "x" });`);

		expect(result.content).toEqual([{ type: "text", text: "page body" }]);
		expect(runs).toBe(1);
		expect([...loaded]).toEqual([]);
		expect(frame.tools.has(DEFERRED)).toBe(false);
	});

	it("returns only the script output and records every nested call", async () => {
		const { frame } = await compose({ readCodemodeLevel: () => "auto" });

		const result = await runScript(
			frame.tools,
			`
			const a = await tools.read({ path: "a.txt" });
			const b = await tools.read({ path: "b.txt" });
			console.log("read both");
			text("total " + (a.length + b.length));
			return { files: 2 };
			`,
			"call-7",
		);

		expect(result.isError).toBeFalsy();
		expect(result.content).toEqual([
			{
				type: "text",
				text: 'total 20\n<console_output>\nread both\n</console_output>\n{\n  "files": 2\n}',
			},
		]);
		const details = result.details as CodemodeToolDetails;
		expect(
			details.calls.map((call) => [call.toolName, call.status, call.inputPreview, call.summary, call.resultTokens]),
		).toEqual([
			["read", "ok", '{"path":"a.txt"}', "read:a.txt", 3],
			["read", "ok", '{"path":"b.txt"}', "read:b.txt", 3],
		]);
	});

	it("stops starting tools once the user spoke up, and keeps what already finished", async () => {
		let superseded = false;
		const started: string[] = [];
		const { frame } = await compose({
			readCodemodeLevel: () => "auto",
			wrapTools: (tools) =>
				wrapRuntimeToolsWithInterceptionPipeline(
					tools,
					new DynamicContributionCatalog<CodingAgentToolInterceptor>(),
				),
		});
		const codemode = frame.tools.get(CODEMODE_TOOL_NAME);
		const result = await codemode?.execute({
			sessionId: "session-1",
			turnId: "turn-1",
			toolCallId: "call-1",
			input: {
				code: `const a = await tools.read({ path: "a.txt" }); console.log(a); await tools.read({ path: "b.txt" });`,
			},
			signal: new AbortController().signal,
			reportPhase: (label) => started.push(label),
			throwIfSuperseded: () => {
				if (superseded) throw new ToolCallSupersededError();
				if (started.length === 1) superseded = true;
			},
		});

		expect(result?.isError).toBe(true);
		const details = result?.details as CodemodeToolDetails;
		expect(details.calls.map((call) => [call.inputPreview, call.status])).toEqual([
			['{"path":"a.txt"}', "ok"],
			['{"path":"b.txt"}', "error"],
		]);
		expect(textOf(result!)).toContain("read:a.txt");
	});

	it("applies a first-line @options max_output_tokens budget to what comes back", async () => {
		const { frame } = await compose({ readCodemodeLevel: () => "auto" });
		const result = await runScript(frame.tools, `// @options: {"max_output_tokens": 40}\nreturn "x".repeat(5000);`);
		const text = textOf(result);
		expect(result.isError).toBe(false);
		expect(text).toContain("output truncated to max_output_tokens=40");
		expect(text.length).toBeLessThan(500);
	});

	it("applies @options timeout_ms as a shorter deadline even while a nested tool is pending", async () => {
		const { frame } = await compose(
			{ readCodemodeLevel: () => "auto" },
			{ lookup: () => new Promise(() => undefined) },
		);
		const started = Date.now();
		const result = await runScript(
			frame.tools,
			`// @options: {"timeout_ms": 60}\nawait tools.${DEFERRED}({ query: "slow" });`,
		);
		expect(result.isError).toBe(true);
		expect((result.details as CodemodeToolDetails).error?.kind).toBe("timeout");
		expect(Date.now() - started).toBeLessThan(3000);
	});

	it("reports an invalid @options line as a script error before running anything", async () => {
		let runs = 0;
		const { frame } = await compose(
			{ readCodemodeLevel: () => "auto" },
			{
				lookup: async () => {
					runs += 1;
					return { content: [{ type: "text", text: "ok" }] };
				},
			},
		);
		const result = await runScript(
			frame.tools,
			`// @options: {"unknown": 1}\nawait tools.${DEFERRED}({ query: "x" });`,
		);
		expect(result.isError).toBe(true);
		expect(textOf(result)).toContain("only supports");
		expect(runs).toBe(0);
	});

	it("estimates tokens of the full result, the returned text and the script, CJK at one per character", async () => {
		const { frame } = await compose(
			{ readCodemodeLevel: () => "auto" },
			{ lookup: async () => ({ content: [{ type: "text", text: "中".repeat(300) + "x".repeat(400) }] }) },
		);
		const code = `await tools.${DEFERRED}({ query: "big" }); return 1;`;

		const result = await runScript(frame.tools, code);

		const details = result.details as CodemodeToolDetails;
		expect(details.calls[0]?.resultTokens).toBe(400);
		expect(details.tokens).toEqual({ returned: 1, script: Math.ceil(code.length / 4) });
	});

	it("keeps a nested call's arguments and result whole", async () => {
		const page = JSON.stringify({ url: "https://a.dev", reader: "line\n".repeat(2_000) }, null, 2);
		const { frame } = await compose(
			{ readCodemodeLevel: () => "auto" },
			{ lookup: async () => ({ content: [{ type: "text", text: page }] }) },
		);

		const result = await runScript(frame.tools, `await tools.${DEFERRED}({ query: "q".repeat(5000) });`);

		const [call] = (result.details as CodemodeToolDetails).calls;
		expect(call?.summary).toBe(page);
		expect(call?.inputPreview).toBe(JSON.stringify({ query: "q".repeat(5000) }));
		expect(call).not.toHaveProperty("summaryOmittedChars");
		expect(call).not.toHaveProperty("inputOmittedChars");
	});

	it("cuts an oversized result and says how many characters are missing, without splitting an emoji", async () => {
		const { frame } = await compose(
			{ readCodemodeLevel: () => "auto" },
			{ lookup: async () => ({ content: [{ type: "text", text: `${"x".repeat(49_999)}😀tail` }] }) },
		);

		const result = await runScript(frame.tools, `return (await tools.${DEFERRED}({ query: "big" })).length;`);

		const [call] = (result.details as CodemodeToolDetails).calls;
		expect(call?.summary).toBe("x".repeat(49_999));
		expect(call?.summaryOmittedChars).toBe(6);
		// The script itself still gets the full text.
		expect(textOf(result)).toBe("50005");
	});

	it("bounds what one script stores in the session, however many large results it reads", async () => {
		const { frame } = await compose(
			{ readCodemodeLevel: () => "auto" },
			{ lookup: async () => ({ content: [{ type: "text", text: "x".repeat(50_000) }] }) },
		);

		const result = await runScript(
			frame.tools,
			`for (let i = 0; i < 20; i++) await tools.${DEFERRED}({ query: "big" });`,
		);

		const { calls } = result.details as CodemodeToolDetails;
		expect(calls).toHaveLength(20);
		expect(calls[0]?.summary).toHaveLength(50_000);
		// Past the run's budget a call still keeps its opening lines and its arguments.
		expect(calls[19]).toMatchObject({
			inputPreview: '{"query":"big"}',
			summary: "x".repeat(300),
			summaryOmittedChars: 49_700,
		});
		expect(JSON.stringify(calls).length).toBeLessThan(320_000);
	});

	it("passes the nested call id and parent request fields to the tool", async () => {
		const seen: string[] = [];
		const { frame } = await compose(
			{ readCodemodeLevel: () => "auto" },
			{
				lookup: async (request) => {
					seen.push(`${request.sessionId}/${request.turnId}/${request.toolCallId}`);
					return { content: [{ type: "text", text: "ok" }] };
				},
			},
		);

		await runScript(
			frame.tools,
			`await tools.${DEFERRED}({ query: "a" }); await tools.${DEFERRED}({ query: "b" });`,
			"call-9",
		);

		expect(seen).toEqual(["session-1/turn-1/call-9#1", "session-1/turn-1/call-9#2"]);
	});

	it("rejects a nested call that an interceptor blocks, and the script can catch it", async () => {
		let runs = 0;
		const lookup = async () => {
			runs += 1;
			return { content: [{ type: "text" as const, text: "never" }] };
		};
		const { frame } = await compose(
			{
				readCodemodeLevel: () => "auto",
				wrapTools: (tools) =>
					new Map(
						[...tools].map(([name, tool]) => [
							name,
							name === DEFERRED
								? {
										...tool,
										execute: async () => {
											throw new Error("Plan mode is active, so lookup was blocked");
										},
									}
								: tool,
						]),
					),
			},
			{ lookup },
		);

		const result = await runScript(
			frame.tools,
			`try { await tools.${DEFERRED}({ query: "x" }); return "ran"; } catch (error) { return "caught: " + error.message; }`,
		);

		expect(result.content).toEqual([{ type: "text", text: "caught: Plan mode is active, so lookup was blocked" }]);
		expect(runs).toBe(0);
		expect((result.details as CodemodeToolDetails).calls[0]).toMatchObject({ status: "error" });
	});

	it("rejects invalid nested input before the tool runs", async () => {
		const { frame } = await compose({ readCodemodeLevel: () => "auto" });

		const result = await runScript(
			frame.tools,
			`try { await tools.read({}); return "ran"; } catch (error) { return error.message; }`,
		);

		expect(textOf(result)).toContain("path");
		expect(textOf(result)).not.toBe("ran");
	});

	it("turns a tool error result into a rejection with the tool's text", async () => {
		const { frame } = await compose(
			{ readCodemodeLevel: () => "auto" },
			{
				lookup: async () => ({ content: [{ type: "text", text: "no such page" }], isError: true }),
			},
		);

		const result = await runScript(
			frame.tools,
			`try { await tools.${DEFERRED}({ query: "x" }); } catch (error) { return error.message; }`,
		);

		expect(textOf(result)).toBe("no such page");
	});

	it("hands image results to the script as content blocks", async () => {
		const { frame } = await compose(
			{ readCodemodeLevel: () => "auto" },
			{
				lookup: async () => ({
					content: [
						{
							type: "image",
							data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
							mimeType: "image/png",
						},
					],
				}),
			},
		);

		const result = await runScript(frame.tools, `image((await tools.${DEFERRED}({ query: "x" }))[0]);`);

		expect(result.content).toEqual([
			{
				type: "image",
				data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
				mimeType: "image/png",
			},
		]);
	});

	it("reports a failing script with its partial output", async () => {
		const { frame } = await compose({ readCodemodeLevel: () => "auto" });

		const result = await runScript(frame.tools, `text("before"); throw new Error("boom");`);

		expect(result.isError).toBe(true);
		expect(textOf(result)).toMatch(/^before\nScript error: .*boom/);
		expect((result.details as CodemodeToolDetails).error).toMatchObject({
			kind: "script",
			message: expect.stringContaining("boom"),
		});
	});

	it("says so when a script produces nothing", async () => {
		const { frame } = await compose({ readCodemodeLevel: () => "auto" });

		const result = await runScript(frame.tools, `const unused = 1;`);

		expect(textOf(result)).toContain("without output");
	});

	it("ends the script as aborted when the signal fires during a nested call", async () => {
		const controller = new AbortController();
		const { frame } = await compose(
			{ readCodemodeLevel: () => "auto" },
			{
				lookup: (request) =>
					new Promise((_, reject) => {
						// Abort once the nested call is really in flight, not on a wall-clock guess.
						setTimeout(() => controller.abort(), 10);
						request.signal.addEventListener("abort", () => reject(new Error("stopped")));
					}),
			},
		);
		const pending = runScript(frame.tools, `await tools.${DEFERRED}({ query: "x" });`, "call-1", controller.signal);

		const result = await pending;

		expect(result.isError).toBe(true);
		expect((result.details as CodemodeToolDetails).error?.kind).toBe("aborted");
		expect((result.details as CodemodeToolDetails).calls[0]).toMatchObject({ toolName: DEFERRED, status: "error" });
	});

	it("resolves bash to its output and exit code, so a non-zero exit does not stop the script", async () => {
		const { frame } = await compose(
			{ readCodemodeLevel: () => "auto" },
			{
				// Mirrors runtime-node's command executors: a non-zero exit throws with the code appended.
				async bash(request) {
					const command = String(request.input.command);
					if (command === "grep -q zzz /etc/hosts") throw new Error("(no output)\n\nCommand exited with code 1");
					if (command === "diff a b") throw new Error("1c1\n< a\n---\n> b\n\nCommand exited with code 1");
					return { content: [{ type: "text", text: "(no output)" }] };
				},
			},
		);

		const result = await runScript(
			frame.tools,
			`const miss = await tools.bash({ command: "grep -q zzz /etc/hosts" });
const differ = await tools.bash({ command: "diff a b" });
const quiet = await tools.bash({ command: "true" });
return JSON.stringify([miss, differ, quiet]);`,
		);

		expect(result.isError).toBeFalsy();
		expect(JSON.parse(textOf(result))).toEqual([
			{ output: "", exitCode: 1 },
			{ output: "1c1\n< a\n---\n> b", exitCode: 1 },
			{ output: "", exitCode: 0 },
		]);
		expect((result.details as CodemodeToolDetails).calls.map((call) => call.status)).toEqual(["ok", "ok", "ok"]);
	});

	it("still rejects bash when the command could not run", async () => {
		const { frame } = await compose(
			{ readCodemodeLevel: () => "auto" },
			{
				async bash() {
					throw new Error("Command timed out after 120 seconds");
				},
			},
		);

		const result = await runScript(
			frame.tools,
			`try { await tools.bash({ command: "sleep 999" }); return "resolved"; } catch (error) { return "rejected: " + error.message; }`,
		);

		expect(textOf(result)).toBe("rejected: Command timed out after 120 seconds");
		expect((result.details as CodemodeToolDetails).calls[0]?.status).toBe("error");
	});

	it("excludes tools that present UI from the script callable set", async () => {
		const { frame } = await compose(
			{ readCodemodeLevel: () => "auto" },
			{
				lookup: async () => ({ content: [{ type: "text", text: "ok" }] }),
			},
		);
		const askTool = {
			name: "ask",
			label: "Ask",
			description: "Ask the user",
			presentsUi: true,
			inputSchema: { type: "object", properties: {} },
			async execute() {
				return { content: [{ type: "text" as const, text: "asked" }] };
			},
		};
		const tools = new Map([...frame.tools, ["ask", askTool]]);
		const composer = new CodingAgentModelCallFrameComposer({
			resolveSystemPromptOptions: () => ({ customPrompt: "test", cwd: "/workspace" }),
			readAvailableTools: () => tools,
			readCodemodeLevel: () => "auto",
		});
		const composed = await composer.compose({
			sessionId: "session-1",
			turnId: "turn-1",
			signal: new AbortController().signal,
			messages: [],
			frame: { instructions: [], tools },
		});

		expect(composed.tools.get(CODEMODE_TOOL_NAME)?.description).not.toContain("tools.ask");
		const result = await runScript(composed.tools, `return typeof tools.ask;`);
		expect(result.isError).toBe(true);
		expect(textOf(result)).toContain("tools.ask does not exist");
		// The tool itself stays callable directly by the model.
		expect(composed.tools.get("ask")).toMatchObject({ name: "ask", presentsUi: true });
	});

	it("answers api() lookups from the callable tools", async () => {
		const { frame } = await compose({ readCodemodeLevel: () => "auto" });

		const result = await runScript(frame.tools, `return await api("${DEFERRED}");`);

		expect(textOf(result)).toContain("lookup");
		expect(textOf(result)).toContain("query");
	});
});

interface Harness {
	readonly frame: Awaited<ReturnType<CodingAgentModelCallFrameComposer["compose"]>>;
	readonly loaded: Set<string>;
}

async function compose(
	options: Partial<CodingAgentModelCallFrameComposerOptions>,
	handlers: {
		readonly lookup?: RuntimeToolDefinition["execute"];
		readonly bash?: RuntimeToolDefinition["execute"];
	} = {},
): Promise<Harness> {
	const tools = new Map<string, RuntimeToolDefinition>([
		[
			"read",
			{
				name: "read",
				label: "Read",
				modelOrder: CODING_AGENT_MODEL_TOOL_ORDER.read,
				description: "Read a file",
				inputSchema: {
					type: "object",
					properties: { path: { type: "string" } },
					required: ["path"],
					additionalProperties: false,
				},
				async execute(request) {
					return { content: [{ type: "text", text: `read:${String(request.input.path)}` }] };
				},
			},
		],
		[
			DEFERRED,
			{
				name: DEFERRED,
				label: "Lookup",
				description: "Look up a docs page",
				inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
				execute: handlers.lookup ?? (async () => ({ content: [{ type: "text", text: "ok" }] })),
			},
		],
	]);
	if (handlers.bash) {
		tools.set("bash", {
			name: "bash",
			label: "Bash",
			description: "Run a command",
			inputSchema: { type: "object", properties: { command: { type: "string" } }, required: ["command"] },
			execute: handlers.bash,
		});
	}
	const loaded = new Set<string>();
	const composer = new CodingAgentModelCallFrameComposer({
		resolveSystemPromptOptions: () => ({ customPrompt: "test", cwd: "/workspace" }),
		readAvailableTools: () => tools,
		deferNonCoreTools: () => true,
		readLoadedToolNames: () => [...loaded],
		activateDeferredTool: (name) => loaded.add(name),
		...options,
	});
	const context: ModelCallFrameCompositionContext = {
		sessionId: "session-1",
		turnId: "turn-1",
		signal: new AbortController().signal,
		messages: [],
		frame: { instructions: [], tools },
	};
	return { frame: await composer.compose(context), loaded };
}

function runScript(
	tools: ReadonlyMap<string, RuntimeToolDefinition>,
	code: string,
	toolCallId = "call-1",
	signal: AbortSignal = new AbortController().signal,
) {
	const codemode = tools.get(CODEMODE_TOOL_NAME);
	if (!codemode) throw new Error("codemode is not in the frame");
	return codemode.execute({ sessionId: "session-1", turnId: "turn-1", toolCallId, input: { code }, signal });
}

function textOf(result: { readonly content: readonly { readonly type: string; readonly text?: string }[] }): string {
	return result.content.flatMap((block) => (block.type === "text" ? [block.text ?? ""] : [])).join("\n");
}
