import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
	parseDebContents,
	parseDebFields,
	parseRpmFields,
	readExpectedVersion,
	verifyLinuxPackageInspection,
} from "./verify-linux-packages.mjs";

const paths = [
	"/opt/Astravia/Astravia",
	"/opt/Astravia/resources/package-type",
	"/usr/share/applications/astravia.desktop",
	"/usr/share/icons/hicolor/512x512/apps/Astravia.png",
	"/usr/share/mime/packages/Astravia.xml",
];
const expectedVersion = "1.2.3";
const deb = { name: "astravia", version: expectedVersion, arch: "amd64", paths };
const rpm = { name: "astravia", version: expectedVersion, arch: "x86_64", paths };

test("Linux package inspection accepts matching Debian and RPM packages", () => {
	assert.doesNotThrow(() => verifyLinuxPackageInspection({ expectedVersion, deb, rpm }));
});

test("Linux package inspection rejects a wrong Debian version", () => {
	assert.throws(
		() => verifyLinuxPackageInspection({ expectedVersion, deb: { ...deb, version: "1.2.2" }, rpm }),
		/Debian version 1\.2\.2 does not match 1\.2\.3/,
	);
});

test("Linux package inspection rejects a Debian package without its MIME definition", () => {
	const mimePath = "/usr/share/mime/packages/Astravia.xml";
	const incompleteDeb = { ...deb, paths: paths.filter((path) => path !== mimePath) };
	assert.throws(() => verifyLinuxPackageInspection({ expectedVersion, deb: incompleteDeb, rpm }), {
		message: `[verify-linux-packages] Debian package is missing ${mimePath}`,
	});
});

for (const [requiredName, wrongCase, expectedError] of [
	["astravia.desktop", "Astravia.desktop", /RPM package is missing \/usr\/share\/applications\/astravia\.desktop/],
	["Astravia.png", "astravia.png", /RPM package has no Astravia hicolor icon/],
]) {
	test(`Linux package inspection rejects an RPM with ${wrongCase} instead of ${requiredName}`, () => {
		const renamedRpm = { ...rpm, paths: paths.map((path) => path.replace(requiredName, wrongCase)) };
		assert.throws(() => verifyLinuxPackageInspection({ expectedVersion, deb, rpm: renamedRpm }), expectedError);
	});
}

test("package command output parsers normalize Debian and RPM metadata", () => {
	assert.deepEqual(
		parseDebFields("Package: astravia\nVersion: 1.2.3\nArchitecture: amd64\nDescription: Astravia\n"),
		{ name: "astravia", version: "1.2.3", arch: "amd64" },
	);
	assert.deepEqual(parseRpmFields("astravia\n1.2.3\nx86_64\n"), {
		name: "astravia",
		version: "1.2.3",
		arch: "x86_64",
	});
	assert.deepEqual(
		parseDebContents(
			"-rwxr-xr-x root/root 123 2026-01-01 00:00 ./opt/Astravia/Astravia\n" +
				"lrwxrwxrwx root/root 0 2026-01-01 00:00 ./usr/bin/astravia -> /opt/Astravia/Astravia\n",
		),
		["/opt/Astravia/Astravia", "/usr/bin/astravia"],
	);
});

test("native package verification uses the release manifest version", async () => {
	const releaseDir = await mkdtemp(join(tmpdir(), "astravia-linux-packages-"));
	try {
		await writeFile(join(releaseDir, "latest-linux.yml"), "version: 9.8.7\n");
		assert.equal(await readExpectedVersion(releaseDir), "9.8.7");
	} finally {
		await rm(releaseDir, { recursive: true, force: true });
	}
});

test("native package verification accepts a pre-release manifest version", async () => {
	const releaseDir = await mkdtemp(join(tmpdir(), "astravia-linux-packages-"));
	try {
		await writeFile(join(releaseDir, "latest-linux.yml"), "version: 0.5.64-3\n");
		assert.equal(await readExpectedVersion(releaseDir), "0.5.64-3");
	} finally {
		await rm(releaseDir, { recursive: true, force: true });
	}
});
