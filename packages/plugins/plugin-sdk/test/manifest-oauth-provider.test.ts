import { describe, expect, it } from "vitest";
import { parsePluginManifest } from "../src/manifest.js";

const provider = {
	id: "gsc",
	label: "Search Console",
	authorizationUrl: "https://accounts.example.com/auth",
	tokenUrl: "https://accounts.example.com/token",
};

function parse(...oauth: unknown[]) {
	return parsePluginManifest({
		id: "seo",
		name: "SEO",
		version: "1.0.0",
		pluginApiVersion: "^2.23.0",
		entry: "dist/mf-manifest.json",
		moduleFederation: { remoteName: "seo", expose: "./plugin" },
		providers: { oauth },
	}).providers?.oauth;
}

describe("plugin OAuth provider manifest", () => {
	it("keeps every declared field", () => {
		const full = {
			...provider,
			scopes: ["read"],
			extraParams: { access_type: "offline" },
			redirectPort: 47_821,
			redirectHost: "localhost",
			clientAuth: "basic",
		};
		expect(parse(full)).toEqual([full]);
	});

	it.each([
		[{ ...provider, tokenUrl: "http://accounts.example.com/token" }],
		[{ ...provider, clientSecret: "never-in-a-manifest" }],
		[{ ...provider, redirectPort: 80 }],
	])("rejects an unsafe declaration", (input) => {
		expect(() => parse(input)).toThrow("providers");
	});

	it("rejects duplicate ids", () => {
		expect(() => parse(provider, provider)).toThrow("Duplicate OAuth provider id");
	});
});
