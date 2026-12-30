import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import AdmZip from "adm-zip";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AbilityLedger, GitHubRepositoryOrigin } from "../../../preload/api-types/abilities";
import { createPluginPackagePreview } from "../../plugins/plugin-package-preview";
import { GitHubClient } from "./github-client";
import { type CommunityBlocks, GitHubInstallService } from "./github-install-service";
import { sha256Of } from "./github-scan";

const REPO = "acme/tools";
const COMMIT_A = "a".repeat(40);
const COMMIT_B = "b".repeat(40);

type Files = Record<string, string>;

function pluginFiles(id: string, version = "1.0.0", built = true): Files {
	return {
		"plugin.json": JSON.stringify({
			id,
			name: id,
			version,
			pluginApiVersion: "2.0.0",
			entry: "dist/index.js",
			moduleFederation: { remoteName: "demo", expose: "./plugin" },
		}),
		...(built ? { "dist/index.js": "export {}" } : { "src/index.ts": "export {}" }),
	};
}

function under(directory: string, files: Files): Files {
	return Object.fromEntries(Object.entries(files).map(([path, content]) => [`${directory}/${path}`, content]));
}

function skill(name: string, body = "Do it."): Files {
	return { "SKILL.md": `---\nname: ${name}\ndescription: About ${name}\n---\n${body}\n` };
}

function zip(files: Files, comment = ""): Buffer {
	const archive = new AdmZip();
	for (const [path, content] of Object.entries(files)) archive.addFile(path, Buffer.from(content));
	if (comment) archive.addZipComment(comment);
	return archive.toBuffer();
}

/** A public GitHub as seen over HTTP: JSON API, pages, git refs and downloads. */
class FakeGitHub {
	files: Files = {};
	commit = COMMIT_A;
	releases: Array<{ tag: string; prerelease?: boolean; packages: Record<string, Buffer> }> = [];
	apiExhausted = false;
	downloads: string[] = [];

	fetch = (async (input: string | URL | Request) => {
		const url = new URL(String(input));
		const path = decodeURIComponent(url.pathname);
		if (url.hostname === "api.github.com") return this.api(path);
		if (url.hostname === "codeload.github.com") {
			const ref = path.replace(`/${REPO}/zip/`, "");
			if (ref !== "HEAD" && ref !== "main") return new Response(null, { status: 404 });
			this.downloads.push("archive");
			return new Response(new Uint8Array(zip(under("tools-main", this.files), this.commit)));
		}
		if (path === `/${REPO}.git/info/refs`)
			return new Response(`001e# service=git-upload-pack\n0000015a${this.commit} HEAD\0multi_ack\n`);
		if (path === `/${REPO}/releases.atom`)
			return new Response(
				this.releases
					.map(
						({ tag }) =>
							`<id>tag:github.com,2008:Repository/7/${tag}</id><link href="https://github.com/${REPO}/releases/tag/${tag}"/>`,
					)
					.join("\n"),
			);
		const assets = /\/releases\/expanded_assets\/(.+)$/.exec(path);
		if (assets) {
			const release = this.releases.find(({ tag }) => tag === assets[1]);
			if (!release) return new Response(null, { status: 404 });
			return new Response(
				Object.entries(release.packages)
					.map(
						([name, data]) =>
							`<li><a href="/${REPO}/releases/download/${release.tag}/${name}">x</a>sha256:${sha256Of(data)}</li>`,
					)
					.join(""),
			);
		}
		const download = /\/releases\/download\/([^/]+)\/(.+)$/.exec(path);
		const data = this.releases.find(({ tag }) => tag === download?.[1])?.packages[download?.[2] ?? ""];
		if (!data) return new Response(null, { status: 404 });
		this.downloads.push(download?.[2] ?? "");
		return new Response(new Uint8Array(data));
	}) as typeof fetch;

	private api(path: string): Response {
		if (this.apiExhausted) return new Response(null, { status: 403 });
		const toJson = ({ tag, prerelease = false, packages }: FakeGitHub["releases"][number]) => ({
			tag_name: tag,
			draft: false,
			prerelease,
			assets: Object.entries(packages).map(([name, data]) => ({
				name,
				size: data.byteLength,
				digest: `sha256:${sha256Of(data)}`,
				browser_download_url: `https://github.com/${REPO}/releases/download/${tag}/${name}`,
			})),
		});
		if (path === `/repos/${REPO}`) return Response.json({ id: 7, full_name: REPO });
		if (path === `/repos/${REPO}/releases`) return Response.json(this.releases.map(toJson));
		const release = this.releases.find(({ tag }) => path === `/repos/${REPO}/releases/tags/${tag}`);
		return release ? Response.json(toJson(release)) : new Response(null, { status: 404 });
	}
}

let stagingDir: string;
let github: FakeGitHub;
let ledger: AbilityLedger;
let skills: Map<string, string>;
let blocks: CommunityBlocks;
let now: number;
let service: GitHubInstallService;

beforeEach(() => {
	stagingDir = mkdtempSync(join(tmpdir(), "astravia-github-"));
	github = new FakeGitHub();
	ledger = {};
	skills = new Map();
	blocks = { plugins: [], repositories: [] };
	now = 0;
	const record = (key: string, version: string, origin?: GitHubRepositoryOrigin): void => {
		ledger[key] = { version, installedAt: "", ...(origin ? { origin } : {}) };
	};
	const preview = (path: string) =>
		createPluginPackagePreview({
			filePath: path,
			buffer: readFileSync(path),
			hostApiVersion: "2.23.0",
			isSystemPlugin: () => false,
			findInstalled: () => undefined,
		});
	service = new GitHubInstallService({
		client: new GitHubClient(((input, init) => github.fetch(input, init)) as typeof fetch),
		stagingDir,
		now: () => now,
		previewPlugin: async (path) => preview(path),
		installPlugin: async (path) => {
			const { id, version } = preview(path);
			record(`plugin:${id}`, version);
			return { id, activeVersion: version };
		},
		importSkill: async (archive, { origin }) => {
			const content = new AdmZip(archive).readAsText("SKILL.md");
			const name = /name: (\S+)/.exec(content)?.[1] ?? "";
			skills.set(name, content);
			record(`skill:${name}`, "0.0.0", origin);
			return { name, version: "0.0.0" };
		},
		hasSkill: (name) => skills.has(name),
		readLedger: () => ledger,
		recordInstall: (_type, name, version, { origin }) =>
			record(`plugin:${name}`, version, origin as GitHubRepositoryOrigin),
		communityBlocks: async () => blocks,
	});
});

afterEach(() => rmSync(stagingDir, { recursive: true, force: true }));

describe("inspecting a repository", () => {
	it("finds Astravia plugins and skills next to other tools' files, without needing a topic", async () => {
		github.files = {
			...under("packages/astravia", {
				...pluginFiles("built"),
				"skills/inner/SKILL.md": skill("inner")["SKILL.md"] ?? "",
			}),
			...under("packages/draft", pluginFiles("draft", "0.1.0", false)),
			"packages/pi/plugin.json": JSON.stringify({ id: "pi", name: "Pi", pluginApiVersion: 1 }),
			"node_modules/x/plugin.json": pluginFiles("dependency")["plugin.json"] ?? "",
			...under("skills/review", skill("review")),
			...under(".claude/skills/review", skill("review", "copy")),
			"docs/SKILL.md": "no frontmatter",
		};
		const result = await service.inspect("1", REPO);
		expect(result.plugins.map(({ key, status, directory }) => [key, status, directory])).toEqual([
			["plugin:built", "ready", "packages/astravia"],
			["plugin:draft", "source-only", "packages/draft"],
		]);
		expect(result.skills.map(({ name, directory }) => [name, directory])).toEqual([["review", "skills/review"]]);
	});

	it("looks only at the folder in the address", async () => {
		github.files = { ...under("a", pluginFiles("one")), ...under("b", pluginFiles("two")) };
		const result = await service.inspect("1", `https://github.com/${REPO}/tree/main/b`);
		expect(result.plugins.map(({ key }) => key)).toEqual(["plugin:two"]);
		expect(result.directory).toBe("b");
		await expect(service.inspect("2", `https://github.com/${REPO}/tree/main/missing`)).rejects.toThrow("not-found");
	});

	it.each([false, true])(
		"prefers release packages and looks past the newest release (API exhausted: %s)",
		async (exhausted) => {
			github.apiExhausted = exhausted;
			github.files = {
				...under("foo", pluginFiles("foo", "3.0.0", false)),
				...under("bar", pluginFiles("bar", "1.0.0", false)),
			};
			github.releases = [
				{
					tag: "foo-v3.0.0-beta.1",
					prerelease: true,
					packages: { "foo-3.0.0-beta.1.astraviapkg": zip(pluginFiles("foo", "3.0.0-beta.1")) },
				},
				{ tag: "foo-v2.0.0", packages: { "foo-2.0.0.astraviapkg": zip(pluginFiles("foo", "2.0.0")) } },
				{
					tag: "v1",
					packages: {
						"foo-1.0.0.astraviapkg": zip(pluginFiles("foo")),
						"bar-1.0.0.astraviapkg": zip(pluginFiles("bar")),
					},
				},
			];
			const result = await service.inspect("1", REPO);
			expect(
				result.plugins.map(({ preview, status, releaseTag }) => [preview.id, preview.version, status, releaseTag]),
			).toEqual([
				["foo", "2.0.0", "ready", "foo-v2.0.0"],
				["bar", "1.0.0", "ready", "v1"],
			]);
			expect(result.releasesSkipped).toBe(false);
		},
	);

	it("installs a pre-release when its address was given", async () => {
		github.releases = [
			{ tag: "v2-beta", prerelease: true, packages: { "foo.astraviapkg": zip(pluginFiles("foo", "2.0.0-beta")) } },
		];
		const result = await service.inspect("1", `https://github.com/${REPO}/releases/tag/v2-beta`);
		expect(result.plugins.map(({ preview }) => preview.version)).toEqual(["2.0.0-beta"]);
	});

	it("refuses what the community index blocks", async () => {
		github.files = under("a", pluginFiles("bad"));
		blocks = { plugins: [{ slug: "bad" }], repositories: [] };
		const result = await service.inspect("1", REPO);
		expect(result.plugins[0]?.status).toBe("blocked");
		await expect(service.install("1", "plugin:bad")).rejects.toThrow("conflict");
		blocks = { plugins: [], repositories: [{ id: 7, repository: "acme/old-name" }] };
		await expect(service.inspect("2", REPO)).rejects.toThrow("blocked");
	});

	it("does not replace a skill that came from somewhere else", async () => {
		github.files = under("skills/review", skill("review"));
		skills.set("review", "mine");
		const result = await service.inspect("1", REPO);
		expect(result.skills[0]?.status).toBe("conflict");
		await expect(service.install("1", "skill:review")).rejects.toThrow("expired");
		expect(skills.get("review")).toBe("mine");
	});

	it("removes the staged packages once the results are dropped", async () => {
		github.files = under("a", pluginFiles("one"));
		const result = await service.inspect("1", REPO);
		const path = result.plugins[0]?.preview.path ?? "";
		expect(existsSync(path)).toBe(true);
		await service.dispose("1");
		expect(existsSync(path)).toBe(false);
		await expect(service.install("1", "plugin:one")).rejects.toThrow("expired");
	});
});

describe("updating", () => {
	it("follows new content of a folder, and downloads nothing while the repository is unchanged", async () => {
		github.files = { ...under("p", pluginFiles("one")), ...under("s/review", skill("review")), "README.md": "1" };
		await service.inspect("1", REPO);
		await service.install("1", "plugin:one");
		await service.install("1", "skill:review");
		github.downloads = [];
		expect(await service.checkUpdates(true)).toEqual({});
		expect(github.downloads).toEqual([]);

		// 无关的提交不算更新。
		github.commit = COMMIT_B;
		github.files["README.md"] = "2";
		expect(await service.checkUpdates(true)).toEqual({});

		Object.assign(
			github.files,
			under("p", pluginFiles("one", "1.1.0")),
			under("s/review", skill("review", "Better.")),
		);
		expect(await service.checkUpdates(true)).toEqual({
			"plugin:one": { version: "1.1.0" },
			"skill:review": { version: COMMIT_B.slice(0, 7) },
		});
		await service.installUpdate("skill", "review");
		await service.installUpdate("plugin", "one");
		expect(skills.get("review")).toContain("Better.");
		expect(ledger["plugin:one"]?.version).toBe("1.1.0");
		expect(await service.checkUpdates(false)).toEqual({});
	});

	it("follows new release packages and keeps known updates when GitHub cannot be reached", async () => {
		const first = zip(pluginFiles("foo"));
		github.releases = [{ tag: "v1", packages: { "foo-1.0.0.astraviapkg": first } }];
		await service.inspect("1", REPO);
		await service.install("1", "plugin:foo");
		github.downloads = [];
		expect(await service.checkUpdates(true)).toEqual({});
		expect(github.downloads).toEqual([]);

		github.releases.unshift({ tag: "v2", packages: { "foo-2.0.0.astraviapkg": zip(pluginFiles("foo", "2.0.0")) } });
		expect(await service.checkUpdates(false)).toEqual({});
		now += 7 * 60 * 60 * 1000;
		expect(await service.checkUpdates(false)).toEqual({ "plugin:foo": { version: "2.0.0" } });
		github.fetch = async () => Promise.reject(new Error("offline"));
		expect(await service.checkUpdates(true)).toEqual({ "plugin:foo": { version: "2.0.0" } });
	});
});
