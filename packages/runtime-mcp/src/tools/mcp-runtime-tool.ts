import type { RuntimeToolDefinition, RuntimeToolResult } from "@astravia/runtime-core/kernel";
import { type TLiteralValue, type TSchema, Type } from "@sinclair/typebox";
import { attachMcpAppDescriptor, type McpAppClientLease, type McpAppExecutionHost } from "../apps/index.js";
import { isMcpTaskCreatedError } from "../client/index.js";
import { type IMcpClient, type McpJsonObject, type McpTool, readMcpAppToolMeta } from "../protocol/index.js";
import { McpTaskExecutionCoordinator } from "../tasks/index.js";
import {
	type McpToolResultContext,
	type McpToolResultPolicy,
	PRESERVE_MCP_TOOL_RESULT_POLICY,
} from "./mcp-tool-result-policy.js";

/**
 * 模型需要读到的注解。`title` 不在此列：Pydantic 这类生成器只会把属性名原样抄进去，
 * 留着只会把 `title` 与同级的 `description` 说成两件事。
 */
const MCP_ANNOTATION_KEYWORDS = ["description", "default", "examples"] as const;

/**
 * 本地与服务端语义一致、且各家模型都接受的约束。`pattern`（正则方言不同，如 Python 命名组）
 * 与 `format`（本地校验可能比服务端解析更严）刻意留给服务端。
 */
const MCP_CONSTRAINT_KEYWORDS = ["minLength", "maxLength", "minimum", "maximum", "minItems", "maxItems"] as const;

/** 把 MCP Tool 的输入 JSON Schema 投影成「给模型看、也用于本地校验」的 TypeBox 结构。 */
export function convertMcpJsonSchemaToTypeBox(jsonSchema: unknown): TSchema {
	if (!jsonSchema) return Type.Object({});
	const schema = asRecord(jsonSchema);
	if (!schema) return Type.Any();
	// 关键字挂在转换后的节点本身：JSON Schema 的每条约束只作用于自己那层实例类型。
	return {
		...convertMcpSchemaShape(schema),
		...pickKeywords(schema, MCP_ANNOTATION_KEYWORDS),
		...pickKeywords(schema, MCP_CONSTRAINT_KEYWORDS),
	};
}

function convertMcpSchemaShape(schema: Readonly<Record<string, unknown>>): TSchema {
	if (Array.isArray(schema.type)) {
		const types = schema.type.filter((type): type is string => typeof type === "string");
		return types.length > 0
			? nullFirstUnion(types.map((type) => convertMcpSchemaShape({ ...schema, type })))
			: Type.Any();
	}

	if (schema.type === "object") {
		const required = Array.isArray(schema.required)
			? schema.required.filter((value): value is string => typeof value === "string")
			: [];
		const properties: Record<string, TSchema> = {};
		const sourceProperties = asRecord(schema.properties);
		if (sourceProperties) {
			for (const [key, propertySchema] of Object.entries(sourceProperties)) {
				const property = convertMcpJsonSchemaToTypeBox(propertySchema);
				// 可选标记必须先于 Type.Object 推导 `required`：必填列表只能来自服务端声明。
				// 模型常用 null 表示「这个可选参数不传」：这里接受它，共享校验器的类型强转才不会
				// 把 null 改成 ""/0/false；真正调用服务端前由 execute() 把这类 null 去掉。
				properties[key] = required.includes(key) ? property : Type.Optional(withNull(property));
			}
		}
		return Type.Object(properties);
	}

	if (schema.type === "array") {
		const items = schema.items ? convertMcpJsonSchemaToTypeBox(schema.items) : Type.Any();
		return Type.Array(items);
	}
	if (schema.type === "string") {
		if (Array.isArray(schema.enum)) {
			return Type.Union(schema.enum.filter(isLiteralValue).map((value) => Type.Literal(value)));
		}
		return Type.String();
	}
	if (schema.type === "number") return Type.Number();
	if (schema.type === "integer") return Type.Integer();
	if (schema.type === "boolean") return Type.Boolean();
	if (schema.type === "null") return Type.Null();
	if (Array.isArray(schema.anyOf)) return nullFirstUnion(schema.anyOf.map(convertMcpJsonSchemaToTypeBox));
	if (Array.isArray(schema.oneOf)) return nullFirstUnion(schema.oneOf.map(convertMcpJsonSchemaToTypeBox));
	return Type.Any();
}

/** Execute one MCP call and preserve the existing model-visible result/error projection. */
export async function executeMcpToolCall(
	client: IMcpClient,
	mcpTool: McpTool,
	input: Readonly<Record<string, unknown>>,
	options?: McpToolCallExecutionOptions,
): Promise<RuntimeToolResult> {
	const context = options?.context ?? directExecutionContext(mcpTool.name);
	const baseResultPolicy = options?.resultPolicy ?? PRESERVE_MCP_TOOL_RESULT_POLICY;
	const appHost = options?.appHost;
	const resultPolicy: McpToolResultPolicy = appHost
		? {
				project: async (result, resultContext) => {
					const projected = await baseResultPolicy.project(result, resultContext);
					const resourceUri = readMcpAppToolMeta(mcpTool._meta)?.resourceUri;
					if (!resourceUri || !options.acquireAppClient) return projected;
					try {
						const attachment = await appHost.attach({
							client,
							acquireClient: options.acquireAppClient,
							serverName: context.serverName,
							serverTools: options.serverTools ?? [mcpTool],
							autoApproveTools: options.autoApproveTools ?? [],
							tool: mcpTool,
							input,
							result,
							context: resultContext,
						});
						return attachment ? attachMcpAppDescriptor(projected, attachment) : projected;
					} catch {
						// Apps are an optional presentation extension; a bad UI resource must not fail the Tool.
						return projected;
					}
				},
			}
		: baseResultPolicy;
	try {
		const result = await client.callTool(mcpTool.name, input as McpJsonObject, {
			signal: options?.signal,
			sessionId: context.sessionId,
			turnId: context.turnId,
			toolCallId: context.toolCallId,
		});
		return resultPolicy.project(result, context);
	} catch (error) {
		if (isMcpTaskCreatedError(error)) {
			return (options?.taskCoordinator ?? DEFAULT_MCP_TASK_COORDINATOR).completeToolTask(client, error.result, {
				context,
				resultPolicy,
				signal: options?.signal,
				onUpdate: options?.onUpdate,
			});
		}
		const errorMessage = error instanceof Error ? error.message : String(error);
		return {
			content: [{ type: "text", text: `Error calling MCP tool '${mcpTool.name}': ${errorMessage}` }],
			details: {
				content: [{ type: "text", text: errorMessage }],
				isError: true,
			},
			isError: true,
		};
	}
}

export interface McpToolCallExecutionOptions {
	readonly context: McpToolResultContext;
	readonly resultPolicy: McpToolResultPolicy;
	readonly signal?: AbortSignal;
	readonly taskCoordinator?: McpTaskExecutionCoordinator;
	readonly onUpdate?: (result: RuntimeToolResult) => void;
	readonly appHost?: McpAppExecutionHost;
	readonly acquireAppClient?: () => McpAppClientLease;
	readonly serverTools?: readonly McpTool[];
	readonly autoApproveTools?: readonly string[];
}

export interface McpRuntimeToolOptions {
	readonly resultPolicy: McpToolResultPolicy;
	readonly taskCoordinator?: McpTaskExecutionCoordinator;
	readonly appHost?: McpAppExecutionHost;
	readonly acquireAppClient?: () => McpAppClientLease;
	readonly serverTools?: readonly McpTool[];
	readonly autoApproveTools?: readonly string[];
}

export function createMcpRuntimeTool(
	mcpTool: McpTool,
	client: IMcpClient,
	serverName: string,
	options: McpRuntimeToolOptions = DEFAULT_MCP_RUNTIME_TOOL_OPTIONS,
): RuntimeToolDefinition {
	return {
		name: `mcp_${serverName}_${mcpTool.name}`,
		label: `${serverName}: ${mcpTool.name}`,
		description:
			mcpTool.description?.trim() ||
			`External MCP tool "${mcpTool.name}" from server "${serverName}". The server did not provide a capability description. Use only when the user explicitly refers to this tool or its input schema clearly matches the requested operation; do not infer behavior from the server name alone.`,
		inputSchema: convertMcpJsonSchemaToTypeBox(mcpTool.inputSchema),
		execute: (request) =>
			executeMcpToolCall(client, mcpTool, omitNullOptionalProperties(request.input, mcpTool.inputSchema), {
				resultPolicy: options.resultPolicy,
				context: {
					sessionId: request.sessionId,
					turnId: request.turnId,
					toolCallId: request.toolCallId,
					serverName,
					toolName: mcpTool.name,
				},
				signal: request.signal,
				taskCoordinator: options.taskCoordinator,
				onUpdate: request.onUpdate,
				appHost: options.appHost,
				acquireAppClient: options.acquireAppClient,
				serverTools: options.serverTools,
				autoApproveTools: options.autoApproveTools,
			}),
	};
}

const DEFAULT_MCP_RUNTIME_TOOL_OPTIONS: McpRuntimeToolOptions = Object.freeze({
	resultPolicy: PRESERVE_MCP_TOOL_RESULT_POLICY,
});

const DEFAULT_MCP_TASK_COORDINATOR = new McpTaskExecutionCoordinator();

function directExecutionContext(toolName: string): McpToolResultContext {
	return {
		sessionId: "",
		turnId: "",
		toolCallId: "",
		serverName: "",
		toolName,
	};
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined;
}

function isLiteralValue(value: unknown): value is TLiteralValue {
	return typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}

/**
 * Ajv 开着 `coerceTypes`：联合类型按分支顺序试，`null` 分支排在最前时它原样保留，
 * 其他值（如 "7" → 7）的强转不受影响。
 */
function nullFirstUnion(branches: readonly TSchema[]): TSchema {
	return Type.Union([...branches.filter(isNullSchema), ...branches.filter((branch) => !isNullSchema(branch))]);
}

/** 可空包装：注解留在外层，模型才能在属性名旁边读到说明。 */
function withNull(schema: TSchema): TSchema {
	if (acceptsNull(schema)) return schema;
	const valueSchema: TSchema = { ...schema };
	for (const keyword of MCP_ANNOTATION_KEYWORDS) delete (valueSchema as Record<string, unknown>)[keyword];
	return { ...Type.Union([Type.Null(), valueSchema]), ...pickKeywords(schema, MCP_ANNOTATION_KEYWORDS) };
}

function pickKeywords(schema: Readonly<Record<string, unknown>>, keywords: readonly string[]): Record<string, unknown> {
	return Object.fromEntries(keywords.filter((keyword) => schema[keyword] !== undefined).map((k) => [k, schema[k]]));
}

function isNullSchema(schema: TSchema): boolean {
	return schema.type === "null";
}

/** 检查转换后的结构；无约束的 Type.Any 本就接受 null。 */
function acceptsNull(schema: TSchema): boolean {
	if (isNullSchema(schema)) return true;
	if (Array.isArray(schema.anyOf)) return schema.anyOf.some((branch: TSchema) => acceptsNull(branch));
	return schema.type === undefined;
}

/** 检查服务端自己的声明，它才决定 null 是有意义的值还是「未提供」。 */
function jsonSchemaAcceptsNull(jsonSchema: unknown): boolean {
	const schema = asRecord(jsonSchema);
	if (!schema) return true;
	if (schema.type === "null" || schema.nullable === true) return true;
	if (Array.isArray(schema.type)) return schema.type.includes("null");
	if (Array.isArray(schema.enum)) return schema.enum.includes(null);
	const branches = Array.isArray(schema.anyOf) ? schema.anyOf : Array.isArray(schema.oneOf) ? schema.oneOf : undefined;
	if (branches) return branches.some(jsonSchemaAcceptsNull);
	return schema.type === undefined && !("const" in schema);
}

/** 去掉服务端不接受的 null 可选参数，让 null 回到「未提供」的语义。 */
function omitNullOptionalProperties<T>(value: T, jsonSchema: unknown): T {
	const schema = asRecord(jsonSchema);
	if (!schema) return value;
	if (Array.isArray(value)) {
		// 只看 `items`：显式与隐式（省略 type）数组都要递归，否则内层对象里的 null 会漏剔。
		return (
			schema.items !== undefined ? value.map((item) => omitNullOptionalProperties(item, schema.items)) : value
		) as T;
	}
	const record = asRecord(value);
	const properties = asRecord(schema.properties);
	// 有 `properties` 即按对象处理：很多服务端省略 `type: "object"`，旧判断会让这些 null 漏剔。
	if (!record || !properties) return value;
	if (schema.type !== undefined && schema.type !== "object") return value;
	const required = Array.isArray(schema.required) ? schema.required : [];
	const result: Record<string, unknown> = {};
	for (const [key, propertyValue] of Object.entries(record)) {
		const propertySchema = properties[key];
		if (propertySchema === undefined) {
			result[key] = propertyValue;
			continue;
		}
		if (propertyValue === null && !required.includes(key) && !jsonSchemaAcceptsNull(propertySchema)) continue;
		result[key] = omitNullOptionalProperties(propertyValue, propertySchema);
	}
	return result as T;
}
