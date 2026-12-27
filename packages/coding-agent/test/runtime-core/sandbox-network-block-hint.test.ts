import { describe, expect, it } from "vitest";
import { looksLikeBlockedNetwork } from "../../src/execution/sandbox/network-block-hint.js";

// 输出取自 macOS Seatbelt 断网时的真实报错（ADR-0178）。
describe("recognising a failure caused by the sandbox blocking the network", () => {
	it.each([
		["curl", "curl: (6) Could not resolve host: example.com"],
		["git", "fatal: unable to access 'https://github.com/x/y.git/': Could not resolve host: github.com"],
		["node DNS", "Error: getaddrinfo ENOTFOUND registry.npmjs.org"],
		["node connect", "Error: connect EPERM 104.16.0.35:443 - Local (0.0.0.0:0)"],
		["python", "urllib.error.URLError: <urlopen error [Errno 8] nodename nor servname provided, or not known>"],
		["go", 'Get "https://proxy.golang.org/": dial tcp: lookup proxy.golang.org: no such host'],
		["pip", "Failed to resolve 'pypi.org' ([Errno 8] nodename nor servname provided, or not known)"],
		["bun install", "error: ConnectionRefused downloading package manifest react"],
		["bun fetch", "error: Unable to connect. Is the computer able to access the url?"],
		["gh", "error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com"],
		["dig", ";; bind: Operation not permitted"],
		[
			"windows",
			"An attempt was made to access a socket in a way forbidden by its access permissions. (api.github.com:443)",
		],
	])("recognises %s", (_tool, output) => {
		expect(looksLikeBlockedNetwork(output)).toBe(true);
	});

	it.each([
		["a local server that is not running", "curl: (7) Failed to connect to localhost port 3000: Connection refused"],
		["a file the sandbox denies", "touch: /etc/hosts: Operation not permitted"],
		["a python file permission error", "PermissionError: [Errno 1] Operation not permitted: '/Users/me/.ssh/config'"],
		["a missing program", "zsh: command not found: claude"],
		["a failing test", "FAIL  src/index.test.ts > resolves the host from config"],
	])("ignores %s", (_case, output) => {
		expect(looksLikeBlockedNetwork(output)).toBe(false);
	});
});
