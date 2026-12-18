import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
	assertAppUpdateConfig,
	buildInnoSignToolCommand,
	innoCompilerArguments,
	unpackedDirectory,
	writeInnoVerificationManifest,
} from "./build-inno-installer.mjs";
import { resolveUpdatePublishConfig } from "./resolve-update-publish-config.mjs";
import { windowsSupplementalArtifactNames } from "./windows-packaging-contract.mjs";
import { createWindowsVersionLayout, writeWindowsAppUpdateConfig } from "./windows-version-layout.mjs";

test("refuses to build an installer whose packed version lost the update feed", async () => {
	const sourceDir = await mkdtemp(join(tmpdir(), "astravia-inno-test-"));
	const version = "0.5.42";
	const resourcesDir = join(sourceDir, "versions", version, "resources");
	await mkdir(resourcesDir, { recursive: true });
	const publishConfig = resolveUpdatePublishConfig({
		ASTRAVIA_UPDATE_PROVIDER: "generic",
		ASTRAVIA_UPDATE_URL: "https://releases.astravia.dev/desktop/test",
	});
	assert.ok(publishConfig);

	try {
		// 版本目录里还没有更新源：必须直接中止，不能打出一个装上就无法自更新的安装包。
		assert.throws(() => assertAppUpdateConfig(sourceDir, version, publishConfig), /updater config missing/);

		await writeWindowsAppUpdateConfig({ appOutDir: sourceDir, version, publishConfig });
		assertAppUpdateConfig(sourceDir, version, publishConfig);
	} finally {
		await rm(sourceDir, { recursive: true, force: true });
	}
});

test("writes a stable versioned file manifest for pre-publish verification", async () => {
	const sourceDir = await mkdtemp(join(tmpdir(), "astravia-inno-test-"));
	const manifestPath = join(sourceDir, "installer.files.json");
	const versionDir = join(sourceDir, "version");
	await mkdir(join(versionDir, "resources"), { recursive: true });
	await Promise.all([
		writeFile(join(versionDir, "Astravia.exe"), "exe"),
		writeFile(join(versionDir, "resources", "app.asar"), "asar"),
	]);

	try {
		await writeInnoVerificationManifest(versionDir, manifestPath, "1.2.3");
		assert.deepEqual(JSON.parse(await readFile(manifestPath, "utf8")), {
			version: "1.2.3",
			files: [
				{ path: "Astravia.exe", size: 3 },
				{ path: "resources/app.asar", size: 4 },
			],
		});
	} finally {
		await rm(sourceDir, { recursive: true, force: true });
	}
});

test("passes Inno Setup a four part numeric VersionInfoVersion", () => {
	const args = innoCompilerArguments({
		version: "0.5.64-3",
		versionInfoVersion: "0.5.64.3",
		shortSourceDir: "C:\\vi\\src",
		releaseDir: "C:\\release",
		arch: "x64",
		installerScript: "C:\\build\\installer.iss",
	});
	assert.ok(args.includes("/DAppVersion=0.5.64-3"));
	assert.ok(args.includes("/DVersionInfoVersion=0.5.64.3"));
	assert.ok(args.includes("/DArch=x64"));
	assert.equal(args.at(-1), "C:\\build\\installer.iss");
});

test("passes a signing tool to Inno so temporary setup copies are signed too", () => {
	const command = buildInnoSignToolCommand("C:\\Program Files\\nodejs\\node.exe", "C:\\app\\inno-sign-file.mjs");
	assert.equal(command, "$qC:\\Program Files\\nodejs\\node.exe$q $qC:\\app\\inno-sign-file.mjs$q $f");
	const args = innoCompilerArguments({
		version: "0.6.53",
		versionInfoVersion: "0.6.53.0",
		shortSourceDir: "C:\\vi\\src",
		releaseDir: "C:\\release",
		arch: "x64",
		installerScript: "C:\\build\\installer.iss",
		signTool: { name: "astravia", command: "$qnode$q $qsign.mjs$q $f" },
	});
	assert.ok(args.includes("/DSignToolName=astravia"));
	assert.ok(args.includes("--signtool=astravia=$qnode$q $qsign.mjs$q $f"));
	assert.equal(args.at(-1), "C:\\build\\installer.iss");
});


test("maps each Windows architecture to the electron-builder unpacked directory", () => {
	assert.equal(unpackedDirectory("x64", "release"), join("release", "win-unpacked"));
	assert.equal(unpackedDirectory("arm64", "release"), join("release", "win-arm64-unpacked"));
	assert.throws(() => unpackedDirectory("ia32", "release"), /unsupported Windows architecture: ia32/);
});

test("names supplemental Windows packages per architecture", () => {
	assert.deepEqual(windowsSupplementalArtifactNames("1.2.3"), [
		"Astravia-1.2.3-win-x64.msi",
		"Astravia-1.2.3-win-x64.zip",
	]);
	assert.deepEqual(windowsSupplementalArtifactNames("1.2.3", "arm64"), [
		"Astravia-1.2.3-win-arm64.msi",
		"Astravia-1.2.3-win-arm64.zip",
	]);
});
