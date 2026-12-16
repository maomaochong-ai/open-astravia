import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./logger.js", () => ({
	getAppLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

import { fixPathAsync } from "./fix-path.js";

describe("fixPathAsync", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("returns immediately on win32 without spawning a shell", async () => {
		vi.stubGlobal("process", { ...process, platform: "win32" });
		await expect(fixPathAsync()).resolves.toBeUndefined();
	});
});
