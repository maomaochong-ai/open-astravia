import { describe, expect, it } from "vitest";
import { resolveSandboxCommandProgram } from "./sandbox-permissions.js";

describe("program an unsandboxed session grant covers", () => {
	it.each([
		["claude -p hi", "claude"],
		['claude -p "summarize; then stop" --output-format json', "claude"],
		["claude -p hi > answer.txt", "claude"],
		["claude -p hi 2>&1", "claude"],
		["/opt/homebrew/bin/gh api /user", "/opt/homebrew/bin/gh"],
		["./claude -p hi", "./claude"],
	])("grants %j by its program", (command, program) => {
		expect(resolveSandboxCommandProgram(command)).toBe(program);
	});

	it.each([
		"claude -p hi | tee answer.txt",
		"claude -p hi && rm -rf build",
		"claude -p hi; curl https://example.com",
		"claude -p $(cat prompt.txt)",
		"claude -p `cat prompt.txt`",
		"ANTHROPIC_BASE_URL=http://proxy claude -p hi",
		"bash -c 'claude -p hi'",
		"env claude -p hi",
		"sudo claude -p hi",
		"xargs claude -p < prompts.txt",
		"",
	])("only allows %j once", (command) => {
		expect(resolveSandboxCommandProgram(command)).toBeUndefined();
	});
});
