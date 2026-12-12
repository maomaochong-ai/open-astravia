import { describe, expect, it } from "vitest";
import { resolveWslTerminalInvocation } from "./wsl-pty-backend.js";

describe("resolveWslTerminalInvocation", () => {
	it("starts wsl.exe with --cd so the distro opens inside the project directory", () => {
		expect(
			resolveWslTerminalInvocation({
				distro: "Ubuntu-22.04",
				remotePath: "/home/me/project",
				homeDirectory: "C:\\Users\\me",
			}),
		).toEqual({
			file: "wsl.exe",
			args: ["-d", "Ubuntu-22.04", "--cd", "/home/me/project"],
			cwd: "C:\\Users\\me",
		});
	});
});
