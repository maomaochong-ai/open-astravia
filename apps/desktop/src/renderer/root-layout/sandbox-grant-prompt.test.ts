import type {
	CodingAgentSandboxAuthorizationFunctionRequest,
	CodingAgentSandboxEscalationAuthorizationFunctionRequest,
} from "@astravia/coding-agent/function-extensions";
import { i18n, initI18n, loadLocaleBundle } from "@shared/i18n";
import { beforeAll, describe, expect, it } from "vitest";
import { formatSandboxGrantPrompt } from "./sandbox-grant-prompt";

const WRITE_REQUEST: CodingAgentSandboxAuthorizationFunctionRequest = {
	requestId: "request-1",
	sessionId: "parent-session",
	title: "沙箱权限请求",
	message: "工具：write\n目标：../outside.txt",
	toolName: "write",
	capability: "file.write",
	target: "../outside.txt",
	resolvedTarget: "/outside.txt",
	sensitive: false,
};

const NETWORK_REQUEST: CodingAgentSandboxEscalationAuthorizationFunctionRequest = {
	requestId: "request-2",
	sessionId: "parent-session",
	title: "沙箱权限请求",
	message: "申请：network",
	toolName: "bash",
	capability: "network",
	command: "bun install",
	cwd: "/work/app",
	justification: "Install the dependencies in package.json",
	sensitive: false,
};

beforeAll(async () => {
	await Promise.all([loadLocaleBundle("en"), loadLocaleBundle("zh")]);
	initI18n();
});

describe("sandbox grant prompt", () => {
	it("names the subagent that asked, in the UI language", () => {
		const fromSubagent = {
			...WRITE_REQUEST,
			origin: { kind: "subagent" as const, sessionId: "child-session", taskName: "review auth" },
		};

		expect(formatSandboxGrantPrompt(fromSubagent, i18n.getFixedT("en", "chat")).message).toBe(
			"Requested by subagent “review auth”\n工具：write\n目标：../outside.txt",
		);
		expect(formatSandboxGrantPrompt(fromSubagent, i18n.getFixedT("zh", "chat")).message).toBe(
			"子代理「review auth」发起的申请\n工具：write\n目标：../outside.txt",
		);
	});

	it("shows the session's own request as the host wrote it", () => {
		expect(formatSandboxGrantPrompt(WRITE_REQUEST, i18n.getFixedT("en", "chat"))).toEqual({
			title: "沙箱权限请求",
			message: "工具：write\n目标：../outside.txt",
		});
	});

	it("asks whether a command may use the network, reason first, in the UI language", () => {
		expect(formatSandboxGrantPrompt(NETWORK_REQUEST, i18n.getFixedT("en", "chat"))).toEqual({
			title: "Let this command use the network?",
			message: [
				"Reason: Install the dependencies in package.json",
				"Command: bun install",
				"Directory: /work/app",
				"",
				"Only network access is opened; file restrictions stay. “Don't ask again this session” lets later commands in this session use the network.",
			].join("\n"),
		});
		expect(formatSandboxGrantPrompt(NETWORK_REQUEST, i18n.getFixedT("zh", "chat")).title).toBe("允许这条命令联网？");
	});

	it("says which program a session-wide unsandboxed approval covers", () => {
		const unsandboxed = {
			...NETWORK_REQUEST,
			capability: "unsandboxed" as const,
			command: 'claude -p "review" && echo done',
			justification: "claude needs its keychain login",
			program: "claude",
		};

		const zh = formatSandboxGrantPrompt(unsandboxed, i18n.getFixedT("zh", "chat"));

		expect(zh.title).toBe("允许这条命令不经沙箱运行？");
		expect(zh.message).toContain('命令：claude -p "review" && echo done');
		expect(zh.message).toContain("只对之后运行 claude 的命令生效");
		expect(
			formatSandboxGrantPrompt({ ...unsandboxed, program: undefined, sensitive: true }, i18n.getFixedT("en", "chat"))
				.message,
		).toContain("it can only be allowed once");
	});

	it("names the subagent above an escalation request too", () => {
		const fromSubagent = {
			...NETWORK_REQUEST,
			origin: { kind: "subagent" as const, sessionId: "child-session", taskName: "worker 3" },
		};

		expect(formatSandboxGrantPrompt(fromSubagent, i18n.getFixedT("en", "chat")).message).toMatch(
			/^Requested by subagent “worker 3”\nReason: Install/,
		);
	});
});
