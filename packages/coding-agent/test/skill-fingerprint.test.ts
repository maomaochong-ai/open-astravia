import path from "node:path";
import { describe, expect, it } from "vitest";
import type { ResourceAccessPort, ResourceFileInfo } from "../src/resources/contracts/resource-access.js";
import { computeSkillsFingerprint } from "../src/resources/runtime/skill-resource-state.js";

const OPTIONS = {
	projectCwd: "/workspace",
	includeAgentSkills: false,
	manifestPath: "/manifest",
};

describe("Skill resource fingerprint", () => {
	it("overlaps metadata reads with a bound and preserves fingerprint identity across completion order", async () => {
		const fixture = createFixture();
		const first = await computeSkillsFingerprint(fixture.access, ["/skills", "/alias"], OPTIONS);
		expect(fixture.peak()).toBeGreaterThan(1);
		expect(fixture.peak()).toBeLessThanOrEqual(8);
		expect(fixture.active()).toBe(0);
		expect(first.split("\n").length).toBeGreaterThan(10);
		expect(first).not.toContain("/alias");
		expect(first).not.toContain("node_modules");
		expect(first).not.toContain(".hidden");
		fixture.reverseCompletion();
		expect(await computeSkillsFingerprint(fixture.access, ["/skills", "/alias"], OPTIONS)).toBe(first);
		fixture.files.set("/skills/SKILL.md", { kind: "file", modifiedAtMs: 2, size: 30 });
		const changed = await computeSkillsFingerprint(fixture.access, ["/skills"], OPTIONS);
		expect(changed).not.toBe(first);
		expect(changed).toContain("F:/skills/SKILL.md:2:30");
		// 目录自身的 mtime 同样进指纹：子项增删会先改变它。
		fixture.files.set("/skills", { kind: "directory", modifiedAtMs: 7, size: 0 });
		expect(await computeSkillsFingerprint(fixture.access, ["/skills"], OPTIONS)).toContain("D:/skills:7");
	});

	it("drains in-flight reads on cancellation and can scan again", async () => {
		const controller = new AbortController();
		const fixture = createFixture(() => controller.abort(new Error("cancel scan")));
		await expect(
			computeSkillsFingerprint(fixture.access, ["/skills"], { ...OPTIONS, signal: controller.signal }),
		).rejects.toThrow("cancel scan");
		expect(fixture.active()).toBe(0);
		expect(await computeSkillsFingerprint(fixture.access, ["/skills"], OPTIONS)).toContain(
			"F:/skills/notes-15.md:1:10",
		);
	});

	it("ignores files that Skill discovery never reads, at any depth", async () => {
		const fixture = createFixture();
		const first = await computeSkillsFingerprint(fixture.access, ["/skills"], OPTIONS);
		// 嵌套目录本身仍进指纹：目录改名意味着嵌套 SKILL.md 的路由变了。
		expect(first).toContain("D:/skills/references:1");
		expect(first).not.toContain("references/guide.md");

		// references/、scripts/ 里的内容不会改变发现出的 Skill 清单：改动不该触发重新发现。
		fixture.files.set("/skills/references/guide.md", { kind: "file", modifiedAtMs: 9, size: 99 });
		fixture.files.set("/skills/scripts/run.sh", { kind: "file", modifiedAtMs: 9, size: 99 });
		expect(await computeSkillsFingerprint(fixture.access, ["/skills"], OPTIONS)).toBe(first);

		// 嵌套的 SKILL.md 与根目录的 Markdown 都是发现结果的一部分，必须照常进指纹。
		fixture.files.set("/skills/nested", { kind: "directory", modifiedAtMs: 4, size: 0 });
		fixture.files.set("/skills/nested/SKILL.md", { kind: "file", modifiedAtMs: 5, size: 12 });
		const withNested = await computeSkillsFingerprint(fixture.access, ["/skills"], OPTIONS);
		expect(withNested).not.toBe(first);
		expect(withNested).toContain("F:/skills/nested/SKILL.md:5:12");
		expect(withNested).toContain("F:/skills/README.md:1:10");

		// 各级 ignore 文件同样参与判断：它决定哪些 Skill 被发现。
		fixture.files.set("/skills/references/.gitignore", { kind: "file", modifiedAtMs: 6, size: 8 });
		expect(await computeSkillsFingerprint(fixture.access, ["/skills"], OPTIONS)).not.toBe(withNested);
	});

	it("still fingerprints an explicitly listed skill file", async () => {
		const fixture = createFixture();

		const fingerprint = await computeSkillsFingerprint(fixture.access, ["/skills/references/guide.md"], OPTIONS);

		expect(fingerprint).toContain("F:/skills/references/guide.md:1:10");
	});

	it("preserves first-path ownership for a symlink and its regular-file target", async () => {
		const fixture = createFixture();
		const base = fixture.access.files;
		const alias = "/skills/alias-skill.md";
		const target = "/skills/notes-0.md";
		const access: ResourceAccessPort = {
			...fixture.access,
			files: {
				...base,
				realPath: (value, options) => base.realPath(value === alias ? target : value, options),
				stat: (value, options) => base.stat(value === alias ? target : value, options),
				readDirectory: async (value, options) => {
					const entries = await base.readDirectory(value, options);
					if (value !== "/skills") return entries;
					return [...entries, { name: "alias-skill.md", kind: "other", symbolicLink: true }];
				},
			},
		};
		const fingerprint = await computeSkillsFingerprint(access, ["/skills"], OPTIONS);
		expect(fingerprint).toContain("F:/skills/alias-skill.md:1:10");
		expect(fingerprint).not.toContain("F:/skills/notes-0.md:");
	});
});

function createFixture(onFileRead?: () => void) {
	const files = new Map<string, ResourceFileInfo>([
		["/skills", { kind: "directory", modifiedAtMs: 1, size: 0 }],
		["/skills/README.md", { kind: "file", modifiedAtMs: 1, size: 10 }],
		["/skills/references", { kind: "directory", modifiedAtMs: 1, size: 0 }],
		["/skills/references/guide.md", { kind: "file", modifiedAtMs: 1, size: 10 }],
		["/skills/scripts", { kind: "directory", modifiedAtMs: 1, size: 0 }],
		["/skills/scripts/run.sh", { kind: "file", modifiedAtMs: 1, size: 10 }],
		...Array.from({ length: 16 }, (_, index): [string, ResourceFileInfo] => [
			`/skills/notes-${index}.md`,
			{ kind: "file", modifiedAtMs: 1, size: 10 },
		]),
	]);
	let active = 0;
	let peak = 0;
	let reverse = false;
	const catalog = (): ResourceFileInfo[] => [...files.keys()].map((key) => files.get(key) as ResourceFileInfo);
	const access: ResourceAccessPort = {
		paths: { ...path.posix, separator: "/", homeDirectory: () => "/home" },
		files: {
			realPath: async (value) => (value === "/alias" || value === "/skills/cycle" ? "/skills" : value),
			stat: async (value, options) => {
				active += 1;
				peak = Math.max(peak, active);
				try {
					await Promise.resolve();
					if (reverse && value.endsWith("0.md")) await Promise.resolve();
					if (value.startsWith("/skills/notes-")) onFileRead?.();
					options?.signal?.throwIfAborted();
					return files.get(value === "/alias" || value === "/skills/cycle" ? "/skills" : value);
				} finally {
					active -= 1;
				}
			},
			readText: async () => {
				throw new Error("fingerprinting must not read contents");
			},
			// 与真实文件系统一致：只列出该目录下的直接子项，因此新增/删除文件都能被观察到。
			readDirectory: async (value) => {
				const prefix = value.endsWith("/") ? value : `${value}/`;
				const names = new Set<string>();
				for (const key of files.keys()) {
					if (!key.startsWith(prefix) || key === value) continue;
					const rest = key.slice(prefix.length);
					if (rest.length === 0) continue;
					names.add(rest.split("/")[0] as string);
				}
				const entries = [...names].map((name) => {
					const info = files.get(`${prefix}${name}`);
					return { name, kind: info?.kind ?? "other", symbolicLink: false };
				});
				if (value !== "/skills") return entries;
				return [
					...entries,
					{ name: "cycle", kind: "other" as const, symbolicLink: true },
					{ name: "missing", kind: "other" as const, symbolicLink: false },
					{ name: ".hidden", kind: "other" as const, symbolicLink: false },
					{ name: "node_modules", kind: "other" as const, symbolicLink: false },
				];
			},
		},
	};
	void catalog;
	return {
		access,
		files,
		peak: () => peak,
		active: () => active,
		reverseCompletion: () => {
			reverse = true;
		},
	};
}
