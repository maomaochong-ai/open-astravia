import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
	innoCompilerArguments,
	unpackedDirectory,
	writeAppUpdateConfig,
	writeInnoVerificationManifest,
} from "./build-inno-installer.mjs";
import { resolveUpdatePublishConfig } from "./resolve-update-publish-config.mjs";
import { windowsSupplementalArtifactNames } from "./windows-packaging-contract.mjs";

test("writes updater config into the version directory installed by Inno", async () => {
	const sourceDir = await mkdtemp(join(tmpdir(), "astravia-inno-test-"));
	const version = "0.5.42";
	const resourcesDir = join(sourceDir, "versions", version, "resources");
	await mkdir(resourcesDir, { recursive: true });

	try {
		const publishConfig = resolveUpdatePublishConfig({
			ASTRAVIA_UPDATE_PROVIDER: "generic",
			ASTRAVIA_UPDATE_URL: "https://releases.astravia.dev/desktop/test",
		});
		assert.ok(publishConfig);
		await writeAppUpdateConfig(sourceDir, version, publishConfig);

		const config = await readFile(join(resourcesDir, "app-update.yml"), "utf8");
		assert.match(config, /provider: generic/);
		assert.match(config, /url: https:\/\/releases\.astravia\.dev\/desktop\/test/);
		assert.match(config, /useMultipleRangeRequest: true/);
		assert.match(config, /updaterCacheDirName: astravia-updater/);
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
