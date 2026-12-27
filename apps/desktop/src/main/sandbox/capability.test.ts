import { afterEach, describe, expect, it, vi } from "vitest";
import { sandboxUnavailableOf } from "../../shared/sandbox-unavailable.js";
import {
	assertSandboxAvailableForMode,
	recheckSandboxCapability,
	SandboxUnavailableError,
	toSandboxUnavailableError,
} from "./capability.js";

describe("sandbox capability errors", () => {
	it("builds a structured SandboxUnavailableError with code and capability details", () => {
		const error = toSandboxUnavailableError({
			status: "unavailable",
			backend: null,
			platform: "linux",
			reason: "binary_not_found",
			details: "bwrap missing",
		});

		expect(error).toBeInstanceOf(SandboxUnavailableError);
		expect(error.code).toBe("SANDBOX_UNAVAILABLE");
		expect(error.capability.platform).toBe("linux");
		expect(error.capability.reason).toBe("binary_not_found");
		expect(error.message).toContain("binary_not_found");
	});

	it("survives IPC, which only carries the message", () => {
		const error = toSandboxUnavailableError({
			status: "unavailable",
			backend: "windows-host",
			platform: "win32",
			binaryPath: "/opt/host.exe",
			reason: "probe_command_failed",
			details: "Error: setup refresh failed with status exit code: 1\n",
		});
		const overIpc = `Error invoking remote method 'astravia:session:create': DesktopConversationError: ${error.message}`;

		expect(sandboxUnavailableOf(overIpc)).toEqual({
			platform: "win32",
			reason: "probe_command_failed",
			details: "Error: setup refresh failed with status exit code: 1",
		});
		expect(sandboxUnavailableOf("Session file is corrupted")).toBeNull();
	});
});

describe("rechecking the sandbox", () => {
	afterEach(() => vi.unstubAllGlobals());

	it("reports the latest reason and keeps blocking sandbox sessions while it is still unavailable", async () => {
		vi.stubGlobal("process", { ...process, platform: "freebsd" });

		await expect(recheckSandboxCapability()).rejects.toThrow(
			"Sandbox is unavailable on freebsd (unsupported_platform)",
		);
		await expect(assertSandboxAvailableForMode("sandbox", async () => "sandbox")).rejects.toBeInstanceOf(
			SandboxUnavailableError,
		);
	});

	it.runIf(process.platform === "darwin")("lets sandbox sessions through again once it works", async () => {
		vi.stubGlobal("process", { ...process, platform: "freebsd" });
		await expect(recheckSandboxCapability()).rejects.toBeInstanceOf(SandboxUnavailableError);
		vi.unstubAllGlobals();

		await recheckSandboxCapability();
		await expect(assertSandboxAvailableForMode("sandbox", async () => "sandbox")).resolves.toBeUndefined();
	});
});
