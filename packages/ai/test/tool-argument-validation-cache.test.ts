import { Type } from "@sinclair/typebox";
import AjvModule from "ajv";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ToolCall } from "../src/types.js";
import {
	createToolArgumentValidator,
	ToolArgumentsValidationError,
	validateToolArguments,
} from "../src/utils/validation.js";

const Ajv = ((AjvModule as unknown as { default?: { prototype: AjvPrototype } }).default ??
	(AjvModule as unknown as { prototype: AjvPrototype })) as { prototype: AjvPrototype };

interface AjvPrototype {
	compile: (...args: unknown[]) => unknown;
	removeSchema: (...args: unknown[]) => unknown;
}

function toolCall(name: string, args: Record<string, unknown>): ToolCall {
	return { type: "toolCall", id: "call-1", name, arguments: args };
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe("tool argument validation cache", () => {
	it("compiles once for repeated calls on the same schema object", () => {
		const compile = vi.spyOn(Ajv.prototype, "compile");
		const tool = {
			name: "echo",
			description: "echo",
			parameters: Type.Object({ same_object_property: Type.String() }),
		};

		expect(validateToolArguments(tool, toolCall("echo", { same_object_property: "a" }))).toEqual({
			same_object_property: "a",
		});
		expect(validateToolArguments(tool, toolCall("echo", { same_object_property: "b" }))).toEqual({
			same_object_property: "b",
		});
		expect(compile.mock.calls.length).toBe(1);
	});

	it("compiles once for rebuilt schema objects with identical content", () => {
		const compile = vi.spyOn(Ajv.prototype, "compile");
		const first = Type.Object({ rebuilt_content_property: Type.String() });
		const second = Type.Object({ rebuilt_content_property: Type.String() });
		expect(first).not.toBe(second);

		validateToolArguments(
			{ name: "echo", description: "echo", parameters: first },
			toolCall("echo", { rebuilt_content_property: "a" }),
		);
		validateToolArguments(
			{ name: "echo", description: "echo", parameters: second },
			toolCall("echo", { rebuilt_content_property: "b" }),
		);
		expect(compile.mock.calls.length).toBe(1);
	});

	it("compiles each distinct schema content once", () => {
		const compile = vi.spyOn(Ajv.prototype, "compile");

		validateToolArguments(
			{ name: "echo", description: "echo", parameters: Type.Object({ distinct_property_a: Type.String() }) },
			toolCall("echo", { distinct_property_a: "a" }),
		);
		validateToolArguments(
			{ name: "echo", description: "echo", parameters: Type.Object({ distinct_property_b: Type.String() }) },
			toolCall("echo", { distinct_property_b: "b" }),
		);
		expect(compile.mock.calls.length).toBe(2);
	});

	it("keeps failure issues stable and clears errors after a cached success", () => {
		const tool = {
			name: "echo",
			description: "echo",
			parameters: Type.Object({ stable_issue_property: Type.String() }),
		};

		const firstIssues = validationIssues(tool, toolCall("echo", {}));
		const secondIssues = validationIssues(tool, toolCall("echo", {}));
		expect(firstIssues).toEqual(secondIssues);
		expect(validateToolArguments(tool, toolCall("echo", { stable_issue_property: "ok" }))).toEqual({
			stable_issue_property: "ok",
		});
		expect(validationIssues(tool, toolCall("echo", {}))).toEqual([
			{ path: "stable_issue_property", message: "must have required property 'stable_issue_property'" },
		]);
	});

	it("keeps discriminator inference when the compiled validator is cached", () => {
		const schema = Type.Object({
			operation: Type.Unsafe({
				oneOf: [
					Type.Object({ type: Type.Literal("add"), nodeId: Type.String() }, { additionalProperties: false }),
					Type.Object(
						{ type: Type.Literal("connect"), sourceNodeId: Type.String(), targetNodeId: Type.String() },
						{ additionalProperties: false },
					),
				],
			}),
		});
		const tool = { name: "edit", description: "edit", parameters: schema };

		const firstMessage = validationMessage(
			tool,
			toolCall("edit", { operation: { type: "connect", sourceNodeId: "s" } }),
		);
		const secondMessage = validationMessage(
			tool,
			toolCall("edit", { operation: { type: "connect", sourceNodeId: "s" } }),
		);
		expect(firstMessage).toContain("must have required property 'targetNodeId'");
		expect(firstMessage).not.toContain("must have required property 'nodeId'");
		expect(secondMessage).toBe(firstMessage);
	});

	it("drops the compiled schema from Ajv's own cache", () => {
		const compile = vi.spyOn(Ajv.prototype, "compile");
		const removeSchema = vi.spyOn(Ajv.prototype, "removeSchema");

		validateToolArguments(
			{ name: "echo", description: "echo", parameters: Type.Object({ remove_schema_property: Type.String() }) },
			toolCall("echo", { remove_schema_property: "a" }),
		);
		expect(compile.mock.calls.length).toBe(1);
		expect(removeSchema.mock.calls.length).toBe(1);
	});

	it("bounds the content cache and recompiles evicted schemas", () => {
		const compile = vi.spyOn(Ajv.prototype, "compile");
		const validateArguments = createToolArgumentValidator(Type.Object({ lru_property_0: Type.String() }));
		expect(validateArguments(toolCall("echo", { lru_property_0: "a" }))).toEqual({ lru_property_0: "a" });

		for (let index = 1; index <= 256; index += 1) {
			validateToolArguments(
				{
					name: "echo",
					description: "echo",
					parameters: Type.Object({ [`lru_property_${index}`]: Type.String() }),
				},
				toolCall("echo", { [`lru_property_${index}`]: "a" }),
			);
		}
		expect(compile.mock.calls.length).toBe(257);

		// The first content was evicted from the content cache; a fresh object with that content compiles again.
		validateToolArguments(
			{ name: "echo", description: "echo", parameters: Type.Object({ lru_property_0: Type.String() }) },
			toolCall("echo", { lru_property_0: "b" }),
		);
		expect(compile.mock.calls.length).toBe(258);
	});

	it("binds a schema once and validates every call", () => {
		const compile = vi.spyOn(Ajv.prototype, "compile");
		const validateArguments = createToolArgumentValidator(Type.Object({ bound_validator_property: Type.String() }));

		expect(validateArguments(toolCall("echo", { bound_validator_property: "a" }))).toEqual({
			bound_validator_property: "a",
		});
		expect(() => validateArguments(toolCall("echo", {}))).toThrow(ToolArgumentsValidationError);
		expect(compile.mock.calls.length).toBe(1);
	});
});

function validationIssues(
	tool: { name: string; description: string; parameters: ReturnType<typeof Type.Object> },
	toolCallValue: ToolCall,
) {
	try {
		validateToolArguments(tool, toolCallValue);
	} catch (error) {
		if (error instanceof ToolArgumentsValidationError) return error.issues;
		throw error;
	}
	throw new Error("Expected validation to fail");
}

function validationMessage(
	tool: { name: string; description: string; parameters: ReturnType<typeof Type.Object> },
	toolCallValue: ToolCall,
): string {
	try {
		validateToolArguments(tool, toolCallValue);
	} catch (error) {
		return error instanceof Error ? error.message : String(error);
	}
	throw new Error("Expected validation to fail");
}
