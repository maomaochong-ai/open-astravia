import type { ErrorObject } from "ajv";
import AjvModule from "ajv";
import addFormatsModule from "ajv-formats";

// Handle both default and named exports
const Ajv = (AjvModule as any).default || AjvModule;
const addFormats = (addFormatsModule as any).default || addFormatsModule;

import type { Tool, ToolCall } from "../types.js";

export interface ToolArgumentValidationIssue {
	readonly path: string;
	readonly message: string;
}

/** Compiled Ajv validator shape; `errors` is a mutable property read synchronously after a failed call. */
export type ToolArgumentValidator = ((data: unknown) => boolean) & { errors?: ErrorObject[] | null };

const MAX_CONTENT_CACHED_VALIDATORS = 256;

// Ajv keys its own compiled-schema cache by schema object identity and keeps entries strongly.
// Callers rebuild projected schemas per model call, so identity alone is not enough.
const validatorsBySchema = new WeakMap<object, ToolArgumentValidator>();
const validatorsByContent = new Map<string, ToolArgumentValidator>();

/** Structured Tool input failure; the message retains the historical detailed diagnostics for direct callers. */
export class ToolArgumentsValidationError extends Error {
	readonly toolName: string;
	readonly issues: readonly ToolArgumentValidationIssue[];

	constructor(
		toolName: string,
		issues: readonly ToolArgumentValidationIssue[],
		receivedArguments: Readonly<Record<string, unknown>>,
	) {
		super(
			`Validation failed for tool "${toolName}":\n${issues.map(formatToolArgumentValidationIssueLine).join("\n")}\n\n` +
				`Received arguments:\n${JSON.stringify(receivedArguments, null, 2)}`,
		);
		this.name = "ToolArgumentsValidationError";
		this.toolName = toolName;
		this.issues = Object.freeze(issues.map((issue) => Object.freeze({ ...issue })));
	}
}

/** Formats only schema paths and constraints, without echoing Tool arguments. */
export function formatToolArgumentValidationIssues(issues: readonly ToolArgumentValidationIssue[]): string {
	return issues.map((issue) => `${issue.path}: ${issue.message}`).join("; ");
}

// Detect if we're in a browser extension environment with strict CSP
// Chrome extensions with Manifest V3 don't allow eval/Function constructor
const isBrowserExtension = typeof globalThis !== "undefined" && (globalThis as any).chrome?.runtime?.id !== undefined;

// Create a singleton AJV instance with formats (only if not in browser extension)
// AJV requires 'unsafe-eval' CSP which is not allowed in Manifest V3
let ajv: any = null;
if (!isBrowserExtension) {
	try {
		ajv = new Ajv({
			allErrors: true,
			strict: false,
			coerceTypes: true,
			discriminator: true,
		});
		addFormats(ajv);
	} catch (_e) {
		// AJV initialization failed (likely CSP restriction)
		console.warn("AJV validation disabled due to CSP restrictions");
	}
}

/**
 * Finds a tool by name and validates the tool call arguments against its TypeBox schema
 * @param tools Array of tool definitions
 * @param toolCall The tool call from the LLM
 * @returns The validated arguments
 * @throws Error if tool is not found or validation fails
 */
export function validateToolCall(tools: Tool[], toolCall: ToolCall): any {
	const tool = tools.find((t) => t.name === toolCall.name);
	if (!tool) {
		throw new Error(`Tool "${toolCall.name}" not found`);
	}
	return validateToolArguments(tool, toolCall);
}

/**
 * Validates tool call arguments against the tool's TypeBox schema
 * @param tool The tool definition with TypeBox schema
 * @param toolCall The tool call from the LLM
 * @returns The validated (and potentially coerced) arguments
 * @throws Error with formatted message if validation fails
 */
export function validateToolArguments(tool: Tool, toolCall: ToolCall): any {
	// Skip validation in browser extension environment (CSP restrictions prevent AJV from working)
	if (!ajv || isBrowserExtension) {
		// Trust the LLM's output without validation
		// Browser extensions can't use AJV due to Manifest V3 CSP restrictions
		return toolCall.arguments;
	}

	return validateToolCallArguments(toolCall, getCompiledValidator(tool.parameters));
}

/**
 * Binds validation for one schema so hot paths do not look up or recompile it on every tool call.
 * The returned function validates, coerces, and throws {@link ToolArgumentsValidationError} like
 * {@link validateToolArguments}.
 */
export function createToolArgumentValidator(schema: unknown): (toolCall: ToolCall) => Record<string, unknown> {
	if (!ajv || isBrowserExtension) {
		return (toolCall) => toolCall.arguments;
	}
	const validate = getCompiledValidator(schema);
	return (toolCall) => validateToolCallArguments(toolCall, validate);
}

function getCompiledValidator(schema: unknown): ToolArgumentValidator {
	const objectSchema = schema !== null && typeof schema === "object" ? schema : undefined;
	if (objectSchema) {
		const cached = validatorsBySchema.get(objectSchema);
		if (cached) return cached;
	}
	const contentKey = stableSchemaKey(schema);
	if (contentKey !== undefined) {
		const cached = validatorsByContent.get(contentKey);
		if (cached) {
			validatorsByContent.delete(contentKey);
			validatorsByContent.set(contentKey, cached);
			if (objectSchema) validatorsBySchema.set(objectSchema, cached);
			return cached;
		}
	}

	const transformed = withInferredDiscriminators(schema);
	const compiled = ajv.compile(transformed) as ToolArgumentValidator;
	// Ajv retains the schema object in its own strong cache; tool parameter schemas are self-contained,
	// so drop that entry after compiling to keep memory bounded by our own cache instead.
	ajv.removeSchema(transformed);

	if (objectSchema) validatorsBySchema.set(objectSchema, compiled);
	if (contentKey !== undefined) {
		if (validatorsByContent.size >= MAX_CONTENT_CACHED_VALIDATORS) {
			const oldest = validatorsByContent.keys().next().value;
			if (oldest !== undefined) validatorsByContent.delete(oldest);
		}
		validatorsByContent.set(contentKey, compiled);
	}
	return compiled;
}

function validateToolCallArguments(toolCall: ToolCall, validate: ToolArgumentValidator): Record<string, unknown> {
	// Clone arguments so AJV can safely mutate for type coercion
	const args = structuredClone(toolCall.arguments);

	// Validate the arguments (AJV mutates args in-place for type coercion)
	if (validate(args)) {
		return args;
	}

	// `validate.errors` is a mutable property on the compiled function: read it in this same
	// synchronous block, before any other validation can run.
	const reportedIssues = validate.errors
		?.filter((error: ErrorObject) => error.keyword !== "if")
		.map(toToolArgumentValidationIssue);
	const issues =
		reportedIssues && reportedIssues.length > 0
			? reportedIssues
			: [{ path: "root", message: "Unknown validation error" }];

	throw new ToolArgumentsValidationError(toolCall.name, issues, toolCall.arguments);
}

function stableSchemaKey(schema: unknown): string | undefined {
	try {
		return serializeStable(schema, new Set());
	} catch {
		return undefined;
	}
}

function serializeStable(value: unknown, seen: Set<object>): string {
	if (Array.isArray(value)) {
		if (seen.has(value)) throw new TypeError("Circular schema");
		seen.add(value);
		const serialized = `[${value.map((item) => serializeStable(item, seen)).join(",")}]`;
		seen.delete(value);
		return serialized;
	}
	if (value !== null && typeof value === "object") {
		if (seen.has(value)) throw new TypeError("Circular schema");
		seen.add(value);
		const record = value as Record<string, unknown>;
		const serialized = `{${Object.keys(record)
			.sort()
			.map((key) => `${JSON.stringify(key)}:${serializeStable(record[key], seen)}`)
			.join(",")}}`;
		seen.delete(value);
		return serialized;
	}
	if (value === undefined) return "undefined";
	if (typeof value === "function" || typeof value === "symbol" || typeof value === "bigint") {
		throw new TypeError(`Unsupported schema value: ${typeof value}`);
	}
	return JSON.stringify(value) ?? "null";
}

function toToolArgumentValidationIssue(error: ErrorObject): ToolArgumentValidationIssue {
	const path = error.instancePath ? error.instancePath.substring(1) : error.params.missingProperty || "root";
	const unexpectedProperty = error.keyword === "additionalProperties" ? error.params.additionalProperty : undefined;
	return {
		path,
		message: `${error.message}${unexpectedProperty ? ` '${unexpectedProperty}'` : ""}`,
	};
}

function formatToolArgumentValidationIssueLine(issue: ToolArgumentValidationIssue): string {
	return `  - ${issue.path}: ${issue.message}`;
}

function withInferredDiscriminators(schema: unknown): unknown {
	if (Array.isArray(schema)) return schema.map(withInferredDiscriminators);
	if (!schema || typeof schema !== "object") return schema;
	const mapped = Object.fromEntries(
		Object.entries(schema).map(([key, value]) => [key, withInferredDiscriminators(value)]),
	);
	const variants = Array.isArray(mapped.oneOf) ? mapped.oneOf : null;
	if (!variants || variants.length < 2 || mapped.discriminator !== undefined) return mapped;
	const propertyName = inferDiscriminatorProperty(variants);
	return propertyName ? { ...mapped, discriminator: { propertyName } } : mapped;
}

function inferDiscriminatorProperty(variants: readonly unknown[]): string | null {
	const firstProperties = schemaProperties(variants[0]);
	if (!firstProperties) return null;
	for (const propertyName of Object.keys(firstProperties)) {
		const values = variants.map((variant) => discriminatorValue(variant, propertyName));
		if (values.every((value) => value !== null) && new Set(values).size === values.length) {
			return propertyName;
		}
	}
	return null;
}

function discriminatorValue(variant: unknown, propertyName: string): string | null {
	if (!variant || typeof variant !== "object" || Array.isArray(variant)) return null;
	const record = variant as Record<string, unknown>;
	if (!Array.isArray(record.required) || !record.required.includes(propertyName)) return null;
	const property = schemaProperties(variant)?.[propertyName];
	if (!property || typeof property !== "object" || Array.isArray(property)) return null;
	const value = (property as Record<string, unknown>).const;
	return typeof value === "string" ? value : null;
}

function schemaProperties(schema: unknown): Record<string, unknown> | null {
	if (!schema || typeof schema !== "object" || Array.isArray(schema)) return null;
	const properties = (schema as Record<string, unknown>).properties;
	return properties && typeof properties === "object" && !Array.isArray(properties)
		? (properties as Record<string, unknown>)
		: null;
}
