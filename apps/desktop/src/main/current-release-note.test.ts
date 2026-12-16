import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readCurrentReleaseNote, stripReleaseNoteHeader } from "./current-release-note";

const SAMPLE = "# Astravia 1.2.3\n<!-- release-status: unreleased -->\n\n## 新增\n\n- 新功能 A\n";

const BILINGUAL = [
	"# Astravia 1.2.3",
	"<!-- release-status: unreleased -->",
	"",
	"## English",
	"",
	"### New",
	"",
	"- Feature A.",
	"",
	"## 中文",
	"",
	"### 新增",
	"",
	"- 新功能 A。",
	"",
	"**Full Changelog**: https://github.com/openastravia/open-astravia/compare/v1.2.2...v1.2.3",
	"",
].join("\n");

describe("stripReleaseNoteHeader", () => {
	it("去掉标题与发布状态标记，只留正文", () => {
		expect(stripReleaseNoteHeader(SAMPLE)).toBe("## 新增\n\n- 新功能 A");
	});

	it("兼容 CRLF，且不误删正文里的二级标题", () => {
		expect(stripReleaseNoteHeader(SAMPLE.replace(/\n/g, "\r\n"))).toBe("## 新增\n\n- 新功能 A");
	});

	it("只有标题时返回空串", () => {
		expect(stripReleaseNoteHeader("# Astravia 1.2.3\n<!-- release-status: unreleased -->\n")).toBe("");
	});
});

describe("readCurrentReleaseNote", () => {
	const dirs: string[] = [];
	afterEach(() => {
		for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
	});

	function makeRoot(): string {
		const dir = mkdtempSync(join(tmpdir(), "release-note-"));
		dirs.push(dir);
		return dir;
	}

	it("打包后读 Resources/release-notes/v<版本>.md", () => {
		const resources = makeRoot();
		mkdirSync(join(resources, "release-notes"));
		writeFileSync(join(resources, "release-notes", "v1.2.3.md"), SAMPLE);
		expect(
			readCurrentReleaseNote({
				version: "1.2.3",
				isPackaged: true,
				resourcesPath: resources,
				cwd: "/nope",
				language: "zh",
			}),
		).toBe("## 新增\n\n- 新功能 A");
	});

	it("开发态读仓库 .github/release-notes（cwd 为 apps/desktop）", () => {
		const repo = makeRoot();
		mkdirSync(join(repo, ".github", "release-notes"), { recursive: true });
		mkdirSync(join(repo, "apps", "desktop"), { recursive: true });
		writeFileSync(join(repo, ".github", "release-notes", "v1.2.3.md"), SAMPLE);
		expect(
			readCurrentReleaseNote({
				version: "1.2.3",
				isPackaged: false,
				resourcesPath: "/nope",
				cwd: join(repo, "apps", "desktop"),
				language: "zh",
			}),
		).toBe("## 新增\n\n- 新功能 A");
	});

	it("双语说明按界面语言只返回一段，Full Changelog 不进正文", () => {
		const resources = makeRoot();
		mkdirSync(join(resources, "release-notes"));
		writeFileSync(join(resources, "release-notes", "v1.2.3.md"), BILINGUAL);
		const base = { version: "1.2.3", isPackaged: true, resourcesPath: resources, cwd: "/nope" };
		expect(readCurrentReleaseNote({ ...base, language: "zh" })).toBe("### 新增\n\n- 新功能 A。");
		expect(readCurrentReleaseNote({ ...base, language: "en" })).toBe("### New\n\n- Feature A.");
	});

	it("文件不存在或正文为空时返回 undefined", () => {
		const resources = makeRoot();
		mkdirSync(join(resources, "release-notes"));
		writeFileSync(join(resources, "release-notes", "v1.0.0.md"), "# Astravia 1.0.0\n");
		const base = { isPackaged: true, resourcesPath: resources, cwd: "/nope", language: "zh" as const };
		expect(readCurrentReleaseNote({ ...base, version: "9.9.9" })).toBeUndefined();
		expect(readCurrentReleaseNote({ ...base, version: "1.0.0" })).toBeUndefined();
	});

	it("开发态把同目录 assets 里的本地配图内嵌，缺失或远端地址保留原样", () => {
		const repo = makeRoot();
		const notesDir = join(repo, ".github", "release-notes");
		mkdirSync(join(notesDir, "assets", "v1.2.3"), { recursive: true });
		mkdirSync(join(repo, "apps", "desktop"), { recursive: true });
		const imageBytes = "RIFF";
		writeFileSync(join(notesDir, "assets", "v1.2.3", "whats-new-zh.webp"), imageBytes);
		const remote = "https://raw.githubusercontent.com/maomaochong-ai/open-astravia/dev/assets/v1.2.3/remote.webp";
		writeFileSync(
			join(notesDir, "v1.2.3.md"),
			[
				"# Astravia 1.2.3",
				"",
				"## 中文",
				"",
				"![本地](./assets/v1.2.3/whats-new-zh.webp)",
				"",
				"![缺图](./assets/v1.2.3/missing.png)",
				"",
				`![远端](${remote})`,
				"",
				"```md",
				"![代码示例](./assets/v1.2.3/whats-new-zh.webp)",
				"```",
				"",
			].join("\n"),
		);

		const note = readCurrentReleaseNote({
			version: "1.2.3",
			isPackaged: false,
			resourcesPath: "/nope",
			cwd: join(repo, "apps", "desktop"),
			language: "zh",
		});
		const dataUrl = `data:image/webp;base64,${Buffer.from(imageBytes).toString("base64")}`;
		expect(note).toContain(`![本地](${dataUrl})`);
		expect(note).toContain("![缺图](./assets/v1.2.3/missing.png)");
		expect(note).toContain(`![远端](${remote})`);
		expect(note).toContain("![代码示例](./assets/v1.2.3/whats-new-zh.webp)");
	});

	it("打包态从 Resources/release-notes/assets 内嵌本地配图", () => {
		const resources = makeRoot();
		const notesDir = join(resources, "release-notes");
		mkdirSync(join(notesDir, "assets", "v1.2.3"), { recursive: true });
		writeFileSync(join(notesDir, "assets", "v1.2.3", "poster.png"), "PNG");
		writeFileSync(join(notesDir, "v1.2.3.md"), "# Astravia 1.2.3\n\n## 新增\n\n![海报](assets/v1.2.3/poster.png)\n");

		const note = readCurrentReleaseNote({
			version: "1.2.3",
			isPackaged: true,
			resourcesPath: resources,
			cwd: "/nope",
			language: "zh",
		});
		expect(note).toContain(`![海报](data:image/png;base64,${Buffer.from("PNG").toString("base64")})`);
	});

	it("只内联当前语言正文的图片，拒绝越出 assets 目录的路径", () => {
		const resources = makeRoot();
		const notesDir = join(resources, "release-notes");
		mkdirSync(join(notesDir, "assets", "v1.2.3"), { recursive: true });
		writeFileSync(join(notesDir, "assets", "v1.2.3", "zh.webp"), "ZH");
		writeFileSync(join(notesDir, "assets", "v1.2.3", "en.webp"), "EN");
		writeFileSync(join(notesDir, "secret.png"), "SECRET");
		writeFileSync(
			join(notesDir, "v1.2.3.md"),
			[
				"# Astravia 1.2.3",
				"",
				"## English",
				"",
				"![en](./assets/v1.2.3/en.webp)",
				"",
				"## 中文",
				"",
				"![zh](./assets/v1.2.3/zh.webp)",
				"",
				"![越界](./assets/../secret.png)",
				"![越界](./assets/v1.2.3/../../secret.png)",
				"",
			].join("\n"),
		);

		const note = readCurrentReleaseNote({
			version: "1.2.3",
			isPackaged: true,
			resourcesPath: resources,
			cwd: "/nope",
			language: "zh",
		});
		expect(note).toContain(`![zh](data:image/webp;base64,${Buffer.from("ZH").toString("base64")})`);
		expect(note).not.toContain("![en]");
		expect(note).not.toContain(Buffer.from("EN").toString("base64"));
		expect(note).toContain("![越界](./assets/../secret.png)");
		expect(note).toContain("![越界](./assets/v1.2.3/../../secret.png)");
		expect(note).not.toContain(Buffer.from("SECRET").toString("base64"));
	});
});
