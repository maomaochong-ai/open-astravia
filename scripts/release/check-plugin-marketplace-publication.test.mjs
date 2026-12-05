import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { verifyMarketplacePublication } from "./check-plugin-marketplace-publication.mjs";

const bytes = Buffer.from("plugin zip bytes");
const digest = createHash("sha256").update(bytes).digest("hex");

function manifest() {
	return {
		schemaVersion: 3,
		repository: "https://github.com/example/market",
		abilities: [{
			type: "plugin",
			slug: "demo",
			releases: [{
				version: "1.2.0",
				minAppVersion: "0.5.58",
				pluginApiVersion: "^2.5.0",
				artifact: { url: "https://api.github.com/repos/example/market/releases/assets/123", sha256: digest },
			}],
		}],
	};
}

const candidateCommit = "a".repeat(40);

function fixture({
	published = true,
	releaseMissing = false,
	apiVersion = "2.5.0",
	schemaVersion = 3,
	appVersion = "0.5.58",
	archive = bytes,
} = {}) {
	const requests = [];
	const fetcher = async (input, init) => {
		const url = String(input);
		requests.push({ url, authorization: new Headers(init?.headers).get("authorization") });
		if (url.endsWith("/releases/tags/v0.5.58")) {
			if (releaseMissing) return new Response(null, { status: 404 });
			return Response.json({
				tag_name: "v0.5.58",
				draft: false,
				prerelease: false,
				published_at: published ? "2026-09-18T00:00:00Z" : null,
				assets: [{ id: 1 }],
			});
		}
		if (url.includes("/contents/apps/desktop/package.json")) {
			return Response.json({
				encoding: "base64",
				content: Buffer.from(JSON.stringify({ version: appVersion })).toString("base64"),
			});
		}
		if (url.includes("/contents/apps/desktop/src/main/plugins/plugin-api-version.ts")) {
			return Response.json({
				encoding: "base64",
				content: Buffer.from(`export const PLUGIN_API_VERSION = "${apiVersion}";`).toString("base64"),
			});
		}
		if (url.includes("/contents/apps/desktop/src/main/abilities/open-marketplace/marketplace-schema.ts")) {
			return Response.json({
				encoding: "base64",
				content: Buffer.from(schemaVersion === 3
					? "export const MARKETPLACE_SCHEMA_VERSION = 3;\nschemaVersion: z.literal(MARKETPLACE_SCHEMA_VERSION)"
					: "schemaVersion: z.union([z.literal(1), z.literal(2)])").toString("base64"),
			});
		}
		if (url.endsWith("/releases/assets/123")) {
			return new Response(null, { status: 302, headers: { location: "https://release-assets.githubusercontent.com/demo.zip" } });
		}
		if (url === "https://release-assets.githubusercontent.com/demo.zip") return new Response(new Uint8Array(archive));
		throw new Error(`Unexpected request: ${url}`);
	};
	return { fetcher, requests };
}

test("accepts an immutable plugin artifact only after its required App release contains the required API", async () => {
	const { fetcher, requests } = fixture();
	const result = await verifyMarketplacePublication(manifest(), { fetcher, token: "secret" });
	assert.deepEqual(result, { releases: 1, appVersions: ["0.5.58"] });
	assert.deepEqual(requests.map((request) => request.authorization), ["Bearer secret", "Bearer secret", "Bearer secret", "Bearer secret", null]);
});

test("blocks a plugin before its minimum App version is publicly released", async () => {
	await assert.rejects(verifyMarketplacePublication(manifest(), { fetcher: fixture({ published: false }).fetcher }), /not a completed stable/);
});

test("accepts an explicitly pinned App candidate when the stable release does not exist yet", async () => {
	const { fetcher, requests } = fixture({ releaseMissing: true });
	assert.deepEqual(await verifyMarketplacePublication(manifest(), {
		fetcher,
		candidateAppCommits: { "0.5.58": candidateCommit },
	}), { releases: 1, appVersions: ["0.5.58"] });
	assert.ok(requests.some(({ url }) => url.endsWith(`/contents/apps/desktop/package.json?ref=${candidateCommit}`)));
});

test("still blocks a missing stable App release when no candidate is configured", async () => {
	await assert.rejects(verifyMarketplacePublication(manifest(), {
		fetcher: fixture({ releaseMissing: true }).fetcher,
	}), /GitHub release check failed \(404\)/);
});

test("blocks candidate refs that are mutable or declare a different App version", async () => {
	await assert.rejects(verifyMarketplacePublication(manifest(), {
		fetcher: fixture({ releaseMissing: true }).fetcher,
		candidateAppCommits: { "0.5.58": "dev" },
	}), /full commit/);
	await assert.rejects(verifyMarketplacePublication(manifest(), {
		fetcher: fixture({ releaseMissing: true, appVersion: "0.5.59" }).fetcher,
		candidateAppCommits: { "0.5.58": candidateCommit },
	}), /expected 0\.5\.58/);
});

test("does not use a candidate to bypass an existing but incomplete stable release", async () => {
	await assert.rejects(verifyMarketplacePublication(manifest(), {
		fetcher: fixture({ published: false }).fetcher,
		candidateAppCommits: { "0.5.58": candidateCommit },
	}), /not a completed stable/);
});

test("blocks a plugin whose declared minimum App lacks the Plugin API", async () => {
	await assert.rejects(verifyMarketplacePublication(manifest(), { fetcher: fixture({ apiVersion: "2.4.0" }).fetcher }), /unavailable in published Desktop/);
});

test("blocks a released App that cannot read marketplace schema v3", async () => {
	await assert.rejects(verifyMarketplacePublication(manifest(), { fetcher: fixture({ schemaVersion: 2 }).fetcher }), /does not support marketplace schema v3/);
});

test("blocks a missing or changed artifact even when App compatibility is valid", async () => {
	await assert.rejects(verifyMarketplacePublication(manifest(), { fetcher: fixture({ archive: Buffer.from("changed") }).fetcher }), /SHA-256 mismatch/);
});

test("checks releases of bundle-only plugins before publication", async () => {
	const source = manifest();
	const plugin = source.abilities[0];
	source.abilities = [{ type: "bundle", slug: "starter", config: { members: [{ type: "plugin", slug: plugin.slug, source: { path: "abilities/plugins/demo" }, releases: plugin.releases }] } }];
	assert.deepEqual(await verifyMarketplacePublication(source, { fetcher: fixture().fetcher }), { releases: 1, appVersions: ["0.5.58"] });
});

const downloadUrl = "https://github.com/example/market/releases/download/plugin-demo/demo-1.2.0.astraviapkg";

function publicFixture({ assets, status = 200, archive = bytes }) {
	const source = manifest();
	const [plugin] = source.abilities;
	const older = structuredClone(plugin.releases[0]);
	older.version = "1.1.0";
	older.artifact.url = downloadUrl.replace("1.2.0", "1.1.0");
	plugin.releases[0].artifact.url = downloadUrl;
	plugin.releases.unshift(older);
	const requests = [];
	const base = fixture();
	const fetcher = async (input, init) => {
		const url = String(input);
		requests.push(url);
		if (url === "https://api.github.com/repos/example/market/releases/tags/plugin-demo") {
			return status === 200 ? Response.json({ assets }) : new Response(null, { status });
		}
		if (url.startsWith("https://github.com/example/market/releases/download/")) return new Response(new Uint8Array(archive));
		return base.fetcher(input, init);
	};
	return {
		source,
		fetcher,
		downloads: () => requests.filter((url) => url.includes("/releases/download/")),
		lookups: () => requests.filter((url) => url.endsWith("/releases/tags/plugin-demo")),
	};
}

const publishedAsset = (url, value = `sha256:${digest}`) => ({ browser_download_url: url, state: "uploaded", digest: value });

test("verifies published packages by GitHub digest without adding to their download counts", async () => {
	const market = publicFixture({ assets: [publishedAsset(downloadUrl), publishedAsset(downloadUrl.replace("1.2.0", "1.1.0"))] });
	assert.equal((await verifyMarketplacePublication(market.source, { fetcher: market.fetcher })).releases, 2);
	assert.deepEqual(market.downloads(), []);
	assert.equal(market.lookups().length, 1);
});

test("blocks a published package whose GitHub digest differs from the index", async () => {
	const market = publicFixture({ assets: [publishedAsset(downloadUrl.replace("1.2.0", "1.1.0")), publishedAsset(downloadUrl, `sha256:${"0".repeat(64)}`)] });
	await assert.rejects(verifyMarketplacePublication(market.source, { fetcher: market.fetcher }), /SHA-256 mismatch/);
});

test("downloads and hashes packages when GitHub cannot supply their digest", async () => {
	for (const options of [
		{ assets: [publishedAsset(downloadUrl, null)] },
		{ status: 404 },
		{ status: 403 },
	]) {
		const market = publicFixture(options);
		await verifyMarketplacePublication(market.source, { fetcher: market.fetcher });
		assert.equal(market.downloads().length, 2);
		const changed = publicFixture({ ...options, archive: Buffer.from("changed") });
		await assert.rejects(verifyMarketplacePublication(changed.source, { fetcher: changed.fetcher }), /SHA-256 mismatch/);
	}
});
