import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { windowsSupplementalArtifactNames } from "./windows-packaging-contract.mjs";
import {
	readExpectedWindowsVersion,
	verifyExtractedWindowsLayout,
} from "./verify-windows-packages.mjs";

async function createLayout(root, version, { withUpdateFeed = true } = {}) {
	const versionDir = join(root, "versions", version);
	await mkdir(join(versionDir, "resources"), { recursive: true });
	await Promise.all([
		writeFile(join(root, "Astravia.exe"), "launcher"),
		writeFile(join(root, "current.json"), `${JSON.stringify({ version })}\n`),
		writeFile(join(versionDir, "Astravia.exe"), "application"),
		writeFile(join(versionDir, "resources", "app.asar"), "archive"),
		...(withUpdateFeed
			? [writeFile(join(versionDir, "resources", "app-update.yml"), "provider: generic\n")]
			: []),
	]);
}

test("Windows supplemental package names are stable and versioned", () => {
	assert.deepEqual(windowsSupplementalArtifactNames("1.2.3"), [
		"Astravia-1.2.3-win-x64.msi",
		"Astravia-1.2.3-win-x64.zip",
	]);
});

test("Windows package inspection accepts the versioned launcher layout at any extraction depth", async () => {
	const root = await mkdtemp(join(tmpdir(), "astravia-windows-package-layout-"));
	try {
		const layoutRoot = join(root, "Program Files", "Astravia");
		await createLayout(layoutRoot, "1.2.3");
		assert.equal(await verifyExtractedWindowsLayout(root, "1.2.3"), layoutRoot);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

test("Windows package inspection rejects an incomplete or wrong-version layout", async () => {
	const root = await mkdtemp(join(tmpdir(), "astravia-windows-package-layout-"));
	try {
		await createLayout(root, "1.2.2");
		await assert.rejects(
			() => verifyExtractedWindowsLayout(root, "1.2.3"),
			/expected one complete 1\.2\.3 layout/,
		);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// 装了却不能自更新的包等于发了个死版本；MSI / ZIP 缺 app-update.yml 时必须当不合格处理。
test("Windows package inspection rejects a layout without the update feed", async () => {
	const root = await mkdtemp(join(tmpdir(), "astravia-windows-package-layout-"));
	try {
		await createLayout(root, "1.2.3", { withUpdateFeed: false });
		await assert.rejects(
			() => verifyExtractedWindowsLayout(root, "1.2.3"),
			/expected one complete 1\.2\.3 layout/,
		);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

test("Windows package verification uses the Inno update manifest version", async () => {
	const releaseDir = await mkdtemp(join(tmpdir(), "astravia-windows-packages-"));
	try {
		await writeFile(join(releaseDir, "latest.yml"), "version: 9.8.7\n");
		assert.equal(await readExpectedWindowsVersion(releaseDir), "9.8.7");
	} finally {
		await rm(releaseDir, { recursive: true, force: true });
	}
});

test("Windows package verification accepts a pre-release update manifest version", async () => {
	const releaseDir = await mkdtemp(join(tmpdir(), "astravia-windows-packages-"));
	try {
		await writeFile(join(releaseDir, "latest.yml"), "version: 0.5.64-3\n");
		assert.equal(await readExpectedWindowsVersion(releaseDir), "0.5.64-3");
	} finally {
		await rm(releaseDir, { recursive: true, force: true });
	}
});
