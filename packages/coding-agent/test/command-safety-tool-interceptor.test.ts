import { describe, expect, it } from "vitest";
import {
	createCommandSafetyToolInterceptor,
	evaluateCommandSafety,
	tokenizeCommandForSafety,
} from "../src/tool-policy/command-safety-tool-interceptor.js";

const policy = {
	dangerousCommandFlags: ["--dangerously-skip-permissions", "--yolo"],
	sandboxReadOnlyPaths: [],
};

describe("command safety policy", () => {
	it("blocks configured dangerous flags as whole tokens or flag=value", () => {
		expect(evaluateCommandSafety("claude --dangerously-skip-permissions", policy).allowed).toBe(false);
		expect(evaluateCommandSafety("codex --yolo=1", policy).allowed).toBe(false);
		expect(evaluateCommandSafety("codex --yolo", policy).allowed).toBe(false);
	});

	it("allows commands without the configured flags", () => {
		expect(evaluateCommandSafety("git status", policy).allowed).toBe(true);
		expect(evaluateCommandSafety("echo --yoloish", policy).allowed).toBe(true);
	});

	it("tokenizes quoted and compound commands", () => {
		expect(tokenizeCommandForSafety("git commit -m 'a b'; rm -rf x")).toEqual([
			"git",
			"commit",
			"-m",
			"a",
			"b",
			"rm",
			"-rf",
			"x",
		]);
	});

	it("intercepts only shell command tools", async () => {
		const interceptor = createCommandSafetyToolInterceptor(policy);
		const blocked = await interceptor.before?.({
			tool: { name: "bash" },
			input: { command: "claude --yolo" },
		} as never);
		expect(blocked).toEqual({ block: { reason: "command contains blocked flag: --yolo" } });
		const otherTool = await interceptor.before?.({
			tool: { name: "read" },
			input: { path: "a.txt" },
		} as never);
		expect(otherTool).toBeUndefined();
		const safeCommand = await interceptor.before?.({
			tool: { name: "shell" },
			input: { command: "ls -la" },
		} as never);
		expect(safeCommand).toBeUndefined();
	});
});
