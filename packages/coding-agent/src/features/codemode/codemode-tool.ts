import type { AgentMessage } from "@astravia/agent-core";
import { type ImageContent, type TextContent, validateToolArguments } from "@astravia/ai";
import type {
	RuntimeToolDefinition,
	RuntimeToolExecutionRequest,
	RuntimeToolResult,
} from "@astravia/runtime-core/kernel";
import {
	type CodemodeError,
	type CodemodeResult,
	CodemodeSandbox,
	type CodemodeTool,
	loadQuickJSWasm,
	toCodemodeIdentifier,
} from "@earendil-works/pi-codemode";
import { DISCOVERY_GLOBALS, type DiscoveryCatalog, discover } from "@earendil-works/pi-codemode/discovery";
import { parseCodemodeSource } from "@earendil-works/pi-codemode/source";
import { type Static, Type } from "@sinclair/typebox";
import { estimateTokens } from "../../compaction/token-policy.js";
import { CODING_AGENT_MODEL_TOOL_ORDER } from "../../tool-policy/model-tool-order.js";
import { renderCodemodeResult } from "./codemode-result.js";
import {
	CODEMODE_TOOL_NAME,
	type CodemodeCallRecord,
	type CodemodeLevel,
	type CodemodeSandboxAssets,
	type CodemodeToolDetails,
} from "./contracts.js";
import { CODEMODE_WORKER_ADMISSION, type WorkerAdmission, type WorkerSlot } from "./worker-admission.js";

const CODEMODE_TIMEOUT_MS = 300_000;
/** `// @options: {"timeout_ms": ...}` may shorten a script or extend it up to this ceiling. */
const CODEMODE_MAX_TIMEOUT_MS = 600_000;
const CODEMODE_MEMORY_LIMIT_BYTES = 256 * 1024 * 1024;
/** Stored per argument or result text: what a direct tool call keeps inline (`result-policy.ts`). */
const CALL_TEXT_MAX_CHARS = 50_000;
/** Stored per run over all calls, since one script can read a whole directory into the session file. */
const RUN_TEXT_MAX_CHARS = 300_000;
/** A call made after the run's budget is spent still keeps this much of each text. */
const CALL_TEXT_MIN_CHARS = 300;

const codemodeSchema = Type.Object({
	description: Type.Optional(
		Type.String({
			description: "Brief user-facing reason for this tool call (max 100 chars).",
			maxLength: 100,
		}),
	),
	code: Type.String({
		description: "The raw body of an async JavaScript function. Not JSON, no code fence.",
	}),
});

export type CodemodeInput = Static<typeof codemodeSchema>;

export const CODEMODE_DESCRIPTION = `Run JavaScript in a sandbox to chain several tool calls and send back only what you need. The input is the raw body of an async function: \`await\` and \`return\` work, and it is not JSON or a code fence.

Call tools as \`await tools.<name>(args)\` with the names under "Tools in scripts" below. They are Astravia's own tool names: if your tool list shows a tool with a prefix such as \`mcp__<server>__\`, drop that prefix. Deferred tools are callable without loading them first. To see a signature: \`return await api("tool_name")\`, or \`return await api({ query: "what you want to do" })\` to search.

A call resolves to the same text a direct call returns, and rejects with that text as the error message when the tool fails. \`bash\` (\`shell\` on Windows) is different: it resolves to \`{ output, exitCode }\`, with stdout and stderr together in \`output\`, and a non-zero exit still resolves, because commands such as \`grep\`, \`diff\` and \`test\` use it for an ordinary answer; check \`exitCode\` yourself. It rejects only when the command could not run, for example on a timeout, an abort or a denied approval. A tool that returns images resolves to a content array. Use \`Promise.allSettled\` when one failure should not stop the rest:

  const found = await tools.grep({ pattern: "closeLabel", filesOnly: true });
  const files = found.split("\\n").filter((line) => line.endsWith(".tsx"));
  const texts = await Promise.allSettled(files.map((path) => tools.read({ path })));
  const missing = files.filter((_, i) => texts[i].status === "fulfilled" && !texts[i].value.includes("closeLabel="));
  const { output, exitCode } = await tools.bash({ command: "git diff --quiet -- src" });
  return { checked: files.length, missing, srcChanged: exitCode === 1, gitError: exitCode > 1 ? output : null };

Only \`text(value)\`, \`console.log()\` and the \`return\` value come back to you, so read, loop, filter and count inside the script. \`image(block)\` returns an image. There is no file system, network, timer, \`require\` or \`import\`; tools are the only way out.

Tool calls are real and a script that fails halfway does not undo the calls that already finished. Read and compute in the script; leave edits and writes the user should review to direct calls after it returns, and do not create scratch files from a script. Tools that show something to the user (rendered views, cards, images, questions, progress) are not available inside a script; call them directly.

A script may start with a first line \`// @options: {"max_output_tokens": 2000, "timeout_ms": 30000}\` to cap the text returned to you or adjust its deadline (up to 10 minutes).`;

/** Appended at the `prefer` level. Fixed text, so the prompt cache rebuilds once after a switch and then hits. */
export const CODEMODE_PREFER_GUIDANCE = `Prefer this tool when a task combines different tools, such as a search followed by reading what it found, MCP or web lookups, or when the intermediate results are large and you only need a conclusion: do the looping and filtering in the script and return the result. A pure command-line pipeline stays in \`bash\`; a script that only calls \`bash\` adds nothing.`;

/** Appended at the `only` level, where no other tool is offered directly. */
export const CODEMODE_ONLY_GUIDANCE = `No tools are provided directly in this session: every tool call must run inside a codemode script. Call the tools listed below from the script, loop and filter there, and return only what you need. Nested calls still pass through the same validation, approvals and interception as direct calls.`;

export type CodemodeOfferedLevel = Exclude<CodemodeLevel, "off">;

const MCP_NAME = /^(mcp__.+?)__.+$/;

/**
 * The names a script calls, so the model need not derive them. MCP tools are summarised per server, since a
 * server can bring dozens; `api()` lists them. The section only changes when the callable tools change.
 */
export function renderCallableTools(names: readonly string[]): string {
	const direct: string[] = [];
	const servers = new Map<string, number>();
	for (const name of [...names].sort()) {
		const namespace = MCP_NAME.exec(name)?.[1];
		if (namespace) servers.set(namespace, (servers.get(namespace) ?? 0) + 1);
		else direct.push(`tools.${toCodemodeIdentifier(name)}`);
	}
	const lines = [`Tools in scripts: ${direct.join(", ") || "none"}.`];
	if (servers.size > 0) {
		const summary = [...servers].map(([server, count]) => `${server} (${count})`).join(", ");
		lines.push(`MCP tools, called as tools.<server>__<tool>; list a server with api("<server>"): ${summary}.`);
	}
	return lines.join("\n");
}

export function codemodeDescription(level: CodemodeOfferedLevel, callableNames: readonly string[] = []): string {
	const parts = [CODEMODE_DESCRIPTION, renderCallableTools(callableNames)];
	if (level === "only") parts.push(CODEMODE_ONLY_GUIDANCE);
	else if (level === "prefer") parts.push(CODEMODE_PREFER_GUIDANCE);
	return parts.join("\n\n");
}

export interface CodemodeToolOptions {
	/** `auto` lists the tool with the neutral description; `prefer` adds guidance to script multi-step work. */
	readonly level: CodemodeOfferedLevel;
	/** The tools a script may call: already wrapped by the turn's interception pipeline. */
	readonly callable: ReadonlyMap<string, RuntimeToolDefinition>;
	readonly assets?: CodemodeSandboxAssets;
	/** Defaults to the process-wide limit of two live workers. */
	readonly admission?: WorkerAdmission;
}

export function createCodemodeTool(options: CodemodeToolOptions): RuntimeToolDefinition<CodemodeInput> {
	return {
		name: CODEMODE_TOOL_NAME,
		label: "Code Mode",
		description: codemodeDescription(options.level, [...options.callable.keys()]),
		inputSchema: codemodeSchema,
		modelOrder: CODING_AGENT_MODEL_TOOL_ORDER.codemode,
		execute: (request) => executeCodemode(request, options),
	};
}

async function executeCodemode(
	request: RuntimeToolExecutionRequest<CodemodeInput>,
	options: CodemodeToolOptions,
): Promise<RuntimeToolResult> {
	const startedAt = Date.now();
	const calls: CodemodeCallRecord[] = [];
	const keepText = createTextKeeper();
	let slot: WorkerSlot | undefined;
	let workerStarted = false;
	let sandbox: CodemodeSandbox | undefined;
	let result: CodemodeResult | undefined;
	let source = { code: request.input.code, options: {} as { maxOutputTokens?: number; timeoutMs?: number } };
	try {
		source = parseCodemodeSource(request.input.code);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		result = { ok: false, error: { kind: "script", message, stack: message }, output: [], calls: [] };
	}
	if (!result) {
		const timeoutMs = Math.min(CODEMODE_MAX_TIMEOUT_MS, Math.max(1, source.options.timeoutMs ?? CODEMODE_TIMEOUT_MS));
		try {
			slot = await (options.admission ?? CODEMODE_WORKER_ADMISSION).reserve(request.signal);
			const reserved = slot;
			const callable = [...options.callable.values()];
			sandbox = new CodemodeSandbox({
				tools: callable.map((tool) => createNestedTool(tool, request, calls, keepText)),
				globals: createDiscoveryGlobals(createCatalog(callable)),
				timeoutMs,
				memoryLimitBytes: CODEMODE_MEMORY_LIMIT_BYTES,
				...(options.assets
					? { wasm: loadQuickJSWasm(options.assets.wasmPath), workerUrl: options.assets.workerUrl }
					: {}),
				acquireWorker: () => {
					workerStarted = true;
					return () => reserved.release();
				},
			});
			result = await sandbox.execute(source.code, { signal: request.signal });
		} catch (error) {
			result = { ok: false, error: toSandboxError(request.signal, error), output: [], calls: [] };
		} finally {
			if (!workerStarted) slot?.release();
			await sandbox?.close();
		}
	}
	const finalResult = result ?? {
		ok: false as const,
		error: { kind: "sandbox" as const, message: "Codemode finished without a result." },
		output: [],
		calls: [],
	};
	const rendered = renderCodemodeResult(finalResult, { maxOutputTokens: source.options.maxOutputTokens });
	const details: CodemodeToolDetails = {
		kind: "codemode",
		calls,
		durationMs: Date.now() - startedAt,
		tokens: {
			returned: estimateContentTokens(rendered.content),
			script: estimateContentTokens([{ type: "text", text: request.input.code }]),
		},
		...(finalResult.ok ? {} : { error: { kind: finalResult.error.kind, message: finalResult.error.message } }),
	};
	return { content: rendered.content, details, isError: rendered.isError };
}

function toSandboxError(signal: AbortSignal, error: unknown): CodemodeError {
	if (signal.aborted) return { kind: "aborted", message: "The tool call was aborted." };
	return { kind: "sandbox", message: error instanceof Error ? error.message : String(error) };
}

/** One sandbox tool per callable tool; it validates and runs like a call the model made itself. */
function createNestedTool(
	tool: RuntimeToolDefinition,
	parent: RuntimeToolExecutionRequest<CodemodeInput>,
	calls: CodemodeCallRecord[],
	keepText: TextKeeper,
): CodemodeTool {
	return {
		name: tool.name,
		description: tool.description,
		inputSchema: tool.inputSchema,
		async execute(args, { signal }) {
			const index = calls.length;
			const startedAt = Date.now();
			const input = keepText(JSON.stringify(args ?? {}) ?? "");
			const inputFields = {
				inputPreview: input.text,
				...(input.omittedChars > 0 ? { inputOmittedChars: input.omittedChars } : {}),
			};
			const record = (
				status: CodemodeCallRecord["status"],
				text: string,
				content: readonly (TextContent | ImageContent)[] = [{ type: "text", text }],
			) => {
				const kept = keepText(text);
				calls[index] = {
					toolName: tool.name,
					...inputFields,
					status,
					durationMs: Date.now() - startedAt,
					summary: kept.text,
					...(kept.omittedChars > 0 ? { summaryOmittedChars: kept.omittedChars } : {}),
					resultTokens: estimateContentTokens(content),
				};
			};
			// Reserve the slot now so records stay in call order when calls overlap.
			calls.push({
				toolName: tool.name,
				...inputFields,
				status: "error",
				durationMs: 0,
				summary: "",
				resultTokens: 0,
			});
			parent.reportPhase?.(`Running ${tool.name}`);
			try {
				const result = await tool.execute({
					sessionId: parent.sessionId,
					turnId: parent.turnId,
					toolCallId: `${parent.toolCallId}#${index + 1}`,
					input: validateNestedInput(tool, args),
					messages: parent.messages,
					signal,
					throwIfSuperseded: parent.throwIfSuperseded,
				});
				const text = joinText(result.content);
				if (result.isError) throw new Error(text);
				record("ok", text || "(image)", result.content);
				if (COMMAND_TOOLS.has(tool.name)) return { output: commandOutput(text), exitCode: 0 };
				return result.content.some((block) => block.type === "image") ? result.content : text;
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				// A non-zero exit is an answer (no match, files differ, test false), not a failure of the call.
				const exit = COMMAND_TOOLS.has(tool.name) ? COMMAND_EXIT.exec(message) : null;
				if (exit) {
					record("ok", message);
					return { output: commandOutput(message.slice(0, exit.index)), exitCode: Number(exit[1]) };
				}
				record("error", message);
				throw error;
			}
		},
	};
}

/** Command tools resolve to `{ output, exitCode }` inside a script. */
const COMMAND_TOOLS = new Set(["bash", "shell"]);
/** How the runtime's command executors end a non-zero exit (runtime-node `foreground-command-executor.ts`). */
const COMMAND_EXIT = /\n\nCommand exited with code (-?\d+)$/;

/** The executors print "(no output)" for a silent command; a script should get an empty string. */
function commandOutput(text: string): string {
	return text === "(no output)" ? "" : text;
}

type TextKeeper = (text: string) => { readonly text: string; readonly omittedChars: number };

/** Cuts the texts of one run to what its session record may hold, first come first served. */
function createTextKeeper(): TextKeeper {
	let remaining = RUN_TEXT_MAX_CHARS;
	return (text) => {
		let end = Math.min(text.length, CALL_TEXT_MAX_CHARS, Math.max(remaining, CALL_TEXT_MIN_CHARS));
		// Do not leave half of a surrogate pair at the cut.
		if (end < text.length && /[\uD800-\uDBFF]/.test(text.charAt(end - 1))) end -= 1;
		remaining -= end;
		return { text: text.slice(0, end), omittedChars: text.length - end };
	};
}

function validateNestedInput(tool: RuntimeToolDefinition, args: unknown): Readonly<Record<string, unknown>> {
	const input = args ?? {};
	if (typeof input !== "object" || Array.isArray(input)) {
		throw new Error(`Tool "${tool.name}" takes an object as its argument.`);
	}
	if (tool.validateInput) return tool.validateInput(input as Record<string, unknown>);
	return validateToolArguments(
		{ name: tool.name, description: tool.description, parameters: Type.Unsafe({ ...tool.inputSchema }) },
		{ type: "toolCall", id: "codemode-validation", name: tool.name, arguments: input as Record<string, unknown> },
	);
}

function estimateContentTokens(content: readonly (TextContent | ImageContent)[]): number {
	return estimateTokens({ role: "toolResult", content: [...content] } as unknown as AgentMessage);
}

function joinText(content: readonly (TextContent | ImageContent)[]): string {
	return content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");
}

function createCatalog(tools: readonly RuntimeToolDefinition[]): DiscoveryCatalog {
	const namespaces = new Set<string>();
	const entries = tools.map((tool) => {
		const namespace = MCP_NAME.exec(tool.name)?.[1];
		if (namespace) namespaces.add(namespace);
		return {
			name: tool.name,
			description: tool.description,
			inputSchema: tool.inputSchema,
			...(namespace ? { namespace } : {}),
		};
	});
	return { tools: entries, namespaces: [...namespaces].map((name) => ({ name })) };
}

function createDiscoveryGlobals(catalog: DiscoveryCatalog): CodemodeTool[] {
	return DISCOVERY_GLOBALS.map((name) => ({
		name,
		spread: true,
		execute: (args) => discover(catalog, name, args as unknown[]),
	}));
}
