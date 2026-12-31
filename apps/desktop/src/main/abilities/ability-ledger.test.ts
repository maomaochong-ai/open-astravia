import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AbilityInstallOrigin } from "../../preload/api-types/abilities.js";

const testHome = vi.hoisted(() => ({ path: "" }));
vi.mock("@astravia/action-rpc", () => ({ getAstraviaHomePath: () => testHome.path }));

const COMMUNITY: AbilityInstallOrigin = {
	kind: "github-marketplace",
	sourceId: "astravia-community",
	marketplace: "Astravia Community",
	marketplaceVersion: "1",
	repository: "https://github.com/example/index",
};
const REPOSITORY: AbilityInstallOrigin = {
	kind: "github-repository",
	repository: "example/plugin",
	fingerprint: "x",
};

beforeEach(() => {
	testHome.path = mkdtempSync(join(tmpdir(), "astravia-ability-ledger-"));
});

afterEach(() => {
	rmSync(testHome.path, { recursive: true, force: true });
});

describe("ability ledger blocks across install sources", () => {
	it("keeps a community block when the same version is reinstalled straight from a repository", async () => {
		vi.resetModules();
		const ledger = await import("./ability-ledger.js");
		ledger.recordAbilityInstall("plugin", "demo", "1.0.0", { origin: COMMUNITY });
		ledger.setPluginLedgerBlock("demo", { reason: { en: "malware" } });

		ledger.recordAbilityInstall("plugin", "demo", "1.0.0", { origin: REPOSITORY });
		expect(ledger.isPluginBlocked("demo")).toBe(true);

		ledger.recordAbilityInstall("plugin", "demo", "1.0.1", { origin: REPOSITORY });
		expect(ledger.isPluginBlocked("demo")).toBe(false);
	});

	it("keeps a repository block when the same version is reinstalled from the community index", async () => {
		vi.resetModules();
		const ledger = await import("./ability-ledger.js");
		ledger.recordAbilityInstall("plugin", "demo", "1.0.0", { origin: REPOSITORY });
		ledger.setPluginLedgerBlock("demo", { reason: { en: "malware" } });

		ledger.recordAbilityInstall("plugin", "demo", "1.0.0", { origin: COMMUNITY });
		expect(ledger.isPluginBlocked("demo")).toBe(true);
	});
});
