import { describe, expect, it } from "vitest";
import {
	firstExplicit,
	replaceLastPathSegment,
	resolveDesktopReleaseConfig,
	toGithubEnv,
	toGithubOutput,
} from "./resolve-desktop-release-config.mjs";

describe("firstExplicit", () => {
	it("skips empty, default, and whitespace tokens", () => {
		expect(firstExplicit("", "default", "  ", "true")).toBe("true");
	});
});

describe("replaceLastPathSegment", () => {
	it("rewrites a URL channel segment", () => {
		expect(replaceLastPathSegment("https://releases.example.com/desktop/stable", "test")).toBe(
			"https://releases.example.com/desktop/test",
		);
	});

	it("rewrites a plain prefix", () => {
		expect(replaceLastPathSegment("desktop/stable", "test")).toBe("desktop/test");
	});

	it("leaves unrelated paths alone", () => {
		expect(replaceLastPathSegment("desktop/artifacts", "test")).toBe("desktop/artifacts");
	});
});

describe("resolveDesktopReleaseConfig", () => {
	it("defaults a fork-style tag run to open-source + the R2 update channel", () => {
		expect(resolveDesktopReleaseConfig({ eventName: "push", refType: "tag", vars: {} })).toMatchObject({
			channel: "default",
			cloudEnabled: "false",
			marketplaceRepository: "",
			marketplaceRef: "",
			releaseTarget: "github",
			shouldPublish: true,
			updateProvider: "generic",
			updateUrl: "https://dl.astravia.dev/app",
			serverUrl: "",
		});
		expect(toGithubEnv(resolveDesktopReleaseConfig({ eventName: "push", refType: "tag", vars: {} }))).not.toContain(
			"ASTRAVIA_OPEN_MARKETPLACE_REF=",
		);
	});

	it("passes the selected marketplace ref through release outputs and build environment", () => {
		const fromVars = resolveDesktopReleaseConfig({
			eventName: "push",
			refType: "tag",
			vars: { ASTRAVIA_OPEN_MARKETPLACE_REF: "marketplace-v3" },
		});
		expect(fromVars.marketplaceRef).toBe("marketplace-v3");
		expect(toGithubOutput(fromVars)).toContain("marketplace_ref=marketplace-v3");
		expect(toGithubEnv(fromVars)).toContain("ASTRAVIA_OPEN_MARKETPLACE_REF=marketplace-v3");
		expect(resolveDesktopReleaseConfig({
			vars: { ASTRAVIA_OPEN_MARKETPLACE_REF: "main" },
			inputs: { marketplace_ref: "marketplace-v3" },
		}).marketplaceRef).toBe("marketplace-v3");
		expect(resolveDesktopReleaseConfig({
			eventName: "push",
			vars: { ASTRAVIA_OPEN_MARKETPLACE_REF: "main" },
			inputs: { marketplace_ref: "marketplace-v3" },
		}).marketplaceRef).toBe("main");
	});

	it.each(["github", "r2"])("uses only explicit marketplace configuration for %s releases", (releaseTarget) => {
		const vars = {
			ASTRAVIA_RELEASE_TARGET: releaseTarget,
			ASTRAVIA_SERVER_URL: "https://api.example.com/api/v1",
		};
		expect(resolveDesktopReleaseConfig({ vars }).marketplaceRepository).toBe("");
		const configured = { ...vars, ASTRAVIA_OPEN_MARKETPLACE_REPOSITORY: "example/catalog" };
		const fromVars = resolveDesktopReleaseConfig({ vars: configured });
		expect(fromVars.marketplaceRepository).toBe("example/catalog");
		expect(toGithubEnv(fromVars)).toContain("ASTRAVIA_OPEN_MARKETPLACE_REPOSITORY=example/catalog");
		expect(resolveDesktopReleaseConfig({
			vars: configured,
			inputs: { marketplace_repository: "example/override" },
		}).marketplaceRepository).toBe("example/override");
		expect(resolveDesktopReleaseConfig({
			eventName: "push",
			vars: configured,
			inputs: { marketplace_repository: "example/ignored" },
		}).marketplaceRepository).toBe("example/catalog");
	});

	it("uses Environment/repo vars on a tag and ignores leftover form inputs", () => {
		const config = resolveDesktopReleaseConfig({
			eventName: "push",
			inputs: { cloud_enabled: "false", server_url: "https://evil.example" },
			vars: {
				ASTRAVIA_CLOUD_ENABLED: "true",
				ASTRAVIA_RELEASE_TARGET: "r2",
				ASTRAVIA_SERVER_URL: "https://api.example.com/api/v1",
				ASTRAVIA_UPDATE_URL: "https://releases.example.com/desktop/stable",
			},
		});
		expect(config).toMatchObject({
			cloudEnabled: "true",
			releaseTarget: "r2",
			serverUrl: "https://api.example.com/api/v1",
			updateProvider: "generic",
			updateUrl: "https://releases.example.com/desktop/stable",
		});
	});

	it("lets workflow_dispatch inputs override vars", () => {
		const config = resolveDesktopReleaseConfig({
			eventName: "workflow_dispatch",
			inputs: {
				channel: "test",
				cloud_enabled: "true",
				release_target: "r2",
				server_url: "https://api.staging.example.com/api/v1",
			},
			vars: {
				ASTRAVIA_CLOUD_ENABLED: "true",
				ASTRAVIA_R2_PREFIX: "desktop/stable",
				ASTRAVIA_SERVER_URL: "https://api.example.com/api/v1",
				ASTRAVIA_UPDATE_URL: "https://releases.example.com/desktop/stable",
			},
		});
		expect(config.serverUrl).toBe("https://api.staging.example.com/api/v1");
		expect(config.updateUrl).toBe("https://releases.example.com/desktop/test");
		expect(config.r2Prefix).toBe("desktop/test");
	});

	it("marks only explicit stable/test dispatches and matching tags for publication", () => {
		expect(
			resolveDesktopReleaseConfig({
				eventName: "workflow_dispatch",
				inputs: { channel: "stable" },
			}),
		).toMatchObject({ shouldPublish: true });
		expect(
			resolveDesktopReleaseConfig({
				eventName: "workflow_dispatch",
				inputs: { channel: "default" },
			}),
		).toMatchObject({ shouldPublish: false });
		expect(
			resolveDesktopReleaseConfig({
				eventName: "push",
				refType: "branch",
				vars: {},
			}),
		).toMatchObject({ shouldPublish: false });
	});

	it("prefers dedicated test vars over last-segment rewrite", () => {
		const config = resolveDesktopReleaseConfig({
			eventName: "workflow_dispatch",
			inputs: { channel: "test", release_target: "r2" },
			vars: {
				ASTRAVIA_SERVER_URL: "https://api.example.com/api/v1",
				ASTRAVIA_R2_PREFIX: "desktop/stable",
				ASTRAVIA_R2_PREFIX_TEST: "desktop/nightly",
				ASTRAVIA_UPDATE_URL: "https://releases.example.com/desktop/stable",
				ASTRAVIA_UPDATE_URL_TEST: "https://releases.example.com/desktop/nightly",
			},
		});
		expect(config.updateUrl).toBe("https://releases.example.com/desktop/nightly");
		expect(config.r2Prefix).toBe("desktop/nightly");
	});

	it("allows an explicit monotonic test build version only on the test channel", () => {
		const config = resolveDesktopReleaseConfig({
			eventName: "workflow_dispatch",
			inputs: { channel: "test", build_version: "0.5.47", release_target: "r2" },
			vars: { ASTRAVIA_SERVER_URL: "https://api.example.com/api/v1" },
		});
		expect(config.buildVersion).toBe("0.5.47");
		expect(toGithubEnv(config)).toContain("ASTRAVIA_DESKTOP_BUILD_VERSION=0.5.47");
		expect(toGithubEnv(config)).toContain("ASTRAVIA_RELEASE_PUBLISH=true");
		expect(toGithubOutput(config)).toContain("build_version=0.5.47");
	});

	it("rejects a test build version on stable or with an invalid version", () => {
		expect(() =>
			resolveDesktopReleaseConfig({
				eventName: "workflow_dispatch",
				inputs: { channel: "stable", build_version: "0.5.47" },
			}),
		).toThrow(/only allowed for the test channel/);
		expect(() =>
			resolveDesktopReleaseConfig({
				eventName: "workflow_dispatch",
				inputs: { channel: "test", build_version: "0.5", release_target: "r2" },
			}),
		).toThrow(/semantic desktop version/);
		expect(() =>
			resolveDesktopReleaseConfig({
				eventName: "workflow_dispatch",
				inputs: { channel: "test", release_target: "github" },
			}),
		).toThrow(/test channel must publish to R2/);
		expect(() =>
			resolveDesktopReleaseConfig({
				eventName: "push",
				vars: {
					ASTRAVIA_RELEASE_CHANNEL: "test",
					ASTRAVIA_RELEASE_TARGET: "r2",
					ASTRAVIA_SERVER_URL: "https://api.example.com/api/v1",
				},
			}),
		).toThrow(/only available through workflow_dispatch/);
	});

	it("rejects a full build without a server URL", () => {
		expect(() =>
			resolveDesktopReleaseConfig({
				eventName: "workflow_dispatch",
				inputs: { cloud_enabled: "true", release_target: "r2" },
				vars: {},
			}),
		).toThrow(/ASTRAVIA_SERVER_URL/);
	});

	it("rejects mixing release targets and desktop editions", () => {
		expect(() =>
			resolveDesktopReleaseConfig({
				eventName: "workflow_dispatch",
				inputs: { release_target: "github", cloud_enabled: "true" },
			}),
		).toThrow(/open-source build/);
		expect(() =>
			resolveDesktopReleaseConfig({
				eventName: "workflow_dispatch",
				inputs: { release_target: "r2", cloud_enabled: "false" },
			}),
		).toThrow(/commercial build/);
	});

	it("omits empty optional keys from GITHUB_ENV", () => {
		const env = toGithubEnv(
			resolveDesktopReleaseConfig({
				eventName: "workflow_dispatch",
				inputs: { release_target: "r2" },
				vars: {
					ASTRAVIA_SERVER_URL: "https://api.example.com/api/v1",
					ASTRAVIA_UPDATE_URL: "https://releases.example.com/desktop/stable",
				},
			}),
		);
		expect(env).toContain("ASTRAVIA_UPDATE_PROVIDER=generic");
		expect(env).toContain("ASTRAVIA_UPDATE_URL=https://releases.example.com/desktop/stable");
		expect(env).toContain("ASTRAVIA_CLOUD_ENABLED=true");
		expect(env).not.toContain("ASTRAVIA_TENANT=");
	});

	it("writes GitHub output lines for the workflow", () => {
		const output = toGithubOutput(
			resolveDesktopReleaseConfig({
				eventName: "workflow_dispatch",
				inputs: { release_target: "github", notes: "rehearsal" },
			}),
		);
		expect(output).toContain("release_target=github");
		expect(output).toContain("notes=rehearsal");
		expect(output).toContain("update_provider=generic");
		expect(output).toContain("update_url=https://dl.astravia.dev/app");
	});
});
