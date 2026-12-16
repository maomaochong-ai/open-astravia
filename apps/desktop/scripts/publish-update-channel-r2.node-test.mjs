import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
	assertChannelObjects,
	channelArtifactPath,
	readChannelMetadata,
	resolveChannelPrefix,
	rewriteChannelMetadata,
} from "./publish-update-channel-r2.mjs";

const windowsMetadata = {
	version: "1.2.3",
	files: [{ url: "Astravia%201.2.3.exe", sha512: "c2hhNTEy", size: 42 }],
	path: "Astravia%201.2.3.exe",
	sha512: "c2hhNTEy",
	releaseDate: "2026-12-07T00:00:00.000Z",
};

test("channelArtifactPath moves installers under the version directory", () => {
	assert.equal(channelArtifactPath("1.2.3", "Astravia-1.2.3-win-x64.exe"), "v1.2.3/Astravia-1.2.3-win-x64.exe");
	assert.equal(
		channelArtifactPath("1.2.3", "https://github.com/owner/repo/releases/download/v1.2.3/Astravia-1.2.3.dmg"),
		"v1.2.3/Astravia-1.2.3.dmg",
	);
	assert.equal(channelArtifactPath("1.2.3", "v1.2.2/Astravia-1.2.2.dmg"), "v1.2.3/Astravia-1.2.2.dmg");
});

test("channelArtifactPath is idempotent and keeps percent-encoded names", () => {
	const once = channelArtifactPath("1.2.3", "Astravia%201.2.3.exe");
	assert.equal(once, "v1.2.3/Astravia%201.2.3.exe");
	assert.equal(channelArtifactPath("1.2.3", once), once);
});

test("rewriteChannelMetadata rewrites every artifact reference and keeps the checksums", () => {
	const rewritten = rewriteChannelMetadata(windowsMetadata, { version: "1.2.3", metadataFile: "latest.yml" });
	assert.deepEqual(rewritten.files, [{ url: "v1.2.3/Astravia%201.2.3.exe", sha512: "c2hhNTEy", size: 42 }]);
	assert.equal(rewritten.path, "v1.2.3/Astravia%201.2.3.exe");
	assert.equal(rewritten.version, "1.2.3");
	assert.equal(rewritten.sha512, "c2hhNTEy");
	assert.equal(rewritten.releaseDate, "2026-12-07T00:00:00.000Z");
});

test("rewriteChannelMetadata leaves a metadata file without path alone", () => {
	const macMetadata = {
		version: "1.2.3",
		files: [{ url: "Astravia-1.2.3-mac.zip", sha512: "c2hhNTEy", size: 7 }],
	};
	const rewritten = rewriteChannelMetadata(macMetadata, { version: "1.2.3", metadataFile: "latest-mac.yml" });
	assert.equal("path" in rewritten, false);
	assert.deepEqual(rewritten.files, [{ url: "v1.2.3/Astravia-1.2.3-mac.zip", sha512: "c2hhNTEy", size: 7 }]);
});

test("rewriteChannelMetadata refuses metadata for another version or without installers", () => {
	assert.throws(
		() => rewriteChannelMetadata({ ...windowsMetadata, version: "1.2.2" }, { version: "1.2.3", metadataFile: "latest.yml" }),
		/declares version 1\.2\.2, expected 1\.2\.3/,
	);
	assert.throws(
		() => rewriteChannelMetadata({ version: "1.2.3", files: [] }, { version: "1.2.3", metadataFile: "latest.yml" }),
		/lists no installers/,
	);
	assert.throws(
		() =>
			rewriteChannelMetadata(
				{ version: "1.2.3", files: [{ url: "Astravia-1.2.3.dmg" }] },
				{ version: "1.2.3", metadataFile: "latest-mac.yml" },
			),
		/has an invalid file entry/,
	);
});

test("resolveChannelPrefix accepts a version directory and rejects a bare host", () => {
	assert.equal(resolveChannelPrefix("https://dl.astravia.dev/app"), "app");
	assert.equal(resolveChannelPrefix("https://dl.astravia.dev/app/"), "app");
	assert.equal(resolveChannelPrefix("https://example.com/releases/desktop/"), "releases/desktop");
	assert.throws(() => resolveChannelPrefix("https://dl.astravia.dev"), /must point at a directory/);
	assert.throws(() => resolveChannelPrefix("https://dl.astravia.dev/app?token=1"), /must not contain/);
});

test("readChannelMetadata publishes only the metadata files clients read", async () => {
	const directory = await mkdtemp(join(tmpdir(), "astravia-update-channel-"));
	try {
		await Promise.all([
			writeFile(join(directory, "latest.yml"), "version: 1.2.3\nfiles:\n  - url: Astravia-1.2.3-win-x64.exe\n    sha512: c2hhNTEy\n    size: 42\n"),
			writeFile(join(directory, "latest-mac-arm64.yml"), "version: 1.2.3\nfiles: []\n"),
		]);
		const documents = await readChannelMetadata({ directory, version: "1.2.3" });
		assert.deepEqual(
			documents.map(({ metadataFile }) => metadataFile),
			["latest.yml"],
		);
		assert.equal(documents[0].document.files[0].url, "v1.2.3/Astravia-1.2.3-win-x64.exe");
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("readChannelMetadata refuses a directory without channel metadata", async () => {
	const directory = await mkdtemp(join(tmpdir(), "astravia-update-channel-"));
	try {
		await writeFile(join(directory, "latest-mac-x64.yml"), "version: 1.2.3\nfiles: []\n");
		await assert.rejects(readChannelMetadata({ directory, version: "1.2.3" }), /contains none of/);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("assertChannelObjects requires every referenced installer to be on R2 with the declared size", async () => {
	const documents = [{ metadataFile: "latest.yml", document: rewriteChannelMetadata(windowsMetadata, { version: "1.2.3", metadataFile: "latest.yml" }) }];
	const seen = [];
	await assertChannelObjects({
		prefix: "app",
		documents,
		headObject: async (key) => {
			seen.push(key);
			return { ContentLength: 42 };
		},
	});
	assert.deepEqual(seen, ["app/v1.2.3/Astravia 1.2.3.exe"]);

	await assert.rejects(
		assertChannelObjects({ prefix: "app", documents, headObject: async () => undefined }),
		/is not on R2/,
	);
	await assert.rejects(
		assertChannelObjects({ prefix: "app", documents, headObject: async () => ({ ContentLength: 41 }) }),
		/is 41 bytes, latest\.yml expects 42/,
	);
});
