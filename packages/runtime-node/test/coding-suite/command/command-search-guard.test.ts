import { posix } from "node:path";
import { describe, expect, it } from "vitest";
import { assertSafeCommandSearch, detectBroadRecursiveGrep, type ToolPathHost } from "../../../src/coding/index.js";

function createPosixHost(homeDirectory: string | undefined): ToolPathHost {
	return {
		path: posix,
		homeDirectory: () => homeDirectory,
		exists: () => false,
		listDirectory: () => undefined,
	};
}

describe("command search guard", () => {
	const host = createPosixHost("/Users/m4");
	const cwd = "/Volumes/attach1/dev/opensource/astravia-proj/openastravia";

	it.each([
		[
			"incident command scanning $HOME/Library/Application Support",
			'grep -rl "审查并合并 PR 190" "$HOME/Library/Application Support" 2>/dev/null | head -5; ls ~/Library/Application\\ Support/Astravia 2>/dev/null | head',
			"$HOME/Library/Application Support",
		],
		["recursive grep on ~", "grep -rn foo ~", "~"],
		["recursive grep on $HOME with trailing slash", 'grep -R "bar" "$HOME/"', "$HOME/"],
		[
			`recursive grep on $\{HOME}/Library/Application Support`,
			`egrep -r -e foo $\{HOME}/Library/Application\\ Support`,
			`$\{HOME}/Library/Application Support`,
		],
		[
			"recursive grep on resolved absolute home Application Support",
			'grep -rI foo "/Users/m4/Library/Application Support"',
			"/Users/m4/Library/Application Support",
		],
		["recursive grep on ~/Library/Caches", "grep --recursive foo ~/Library/Caches", "~/Library/Caches"],
		["recursive grep on filesystem root", "/usr/bin/grep -rn foo /", "/"],
		["env-prefixed grep with -- separator", "LC_ALL=C grep -r -- foo ~/Library", "~/Library"],
		["relative traversal resolving to home root", "grep -r foo ..", ".."],
	])("blocks %s", (_label, command, expectedTarget) => {
		const testCwd = expectedTarget === ".." ? "/Users/m4/workspace" : cwd;
		expect(detectBroadRecursiveGrep(command, testCwd, host)).toMatchObject({ target: expectedTarget });
		expect(() => assertSafeCommandSearch(command, testCwd, host)).toThrow(/Blocked recursive/);
	});

	it.each([
		["specific Application Support subdirectory", 'grep -rl "PR 190" "$HOME/Library/Application Support/Astravia"'],
		["specific .astravia subdirectory", 'grep -rl "PR 190" ~/.astravia/agent/sessions'],
		["workspace relative directory", 'grep -rn "BackgroundCommandService" packages/runtime-node'],
		["non-recursive grep on file in home", 'grep "PATH" ~/.zshrc'],
		["piped grep without directory target", "ls -la ~ | grep Library"],
		["ripgrep on Application Support", 'rg -l "PR 190" "$HOME/Library/Application Support"'],
		["git grep", 'git grep "autoPromoted"'],
		["broad path used as search pattern rather than target", 'grep -r "$HOME/Library/Application Support" ./src'],
		["grep targeting relative path with -e flag", 'grep -r -e "foo" ./packages'],
	])("allows %s", (_label, command) => {
		expect(detectBroadRecursiveGrep(command, cwd, host)).toBeUndefined();
		expect(() => assertSafeCommandSearch(command, cwd, host)).not.toThrow();
	});

	it("still blocks ~ and $HOME patterns when remote host homeDirectory is unknown", () => {
		const remoteHost = createPosixHost(undefined);
		expect(
			detectBroadRecursiveGrep('grep -rl "needle" "$HOME/Library/Application Support"', "/srv/app", remoteHost),
		).toMatchObject({ executable: "grep", target: "$HOME/Library/Application Support" });
		expect(detectBroadRecursiveGrep("grep -rn needle ~", "/srv/app", remoteHost)).toMatchObject({
			executable: "grep",
			target: "~",
		});
	});
});
