/**
 * 工作模式注册表的事实源合同。
 *
 * `modes/*.md` 是唯一编辑来源，`modes-data.ts` 是 `scripts/build-agent-modes.mjs`
 * 的产物。手改产物在类型层完全看不出来，但会让「改了 md 却不生效」变成静默故障，
 * 所以这里按事实源逐条比对。
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ALL_AGENT_MODES, DEFAULT_AGENT_MODE, getModePrompt, isAgentMode, MODE_PROMPTS } from "./index.js";

const modesDir = join(dirname(fileURLToPath(import.meta.url)), "modes");

/** 与 build-agent-modes.mjs 相同的正文解析：frontmatter 切分 + `{{> name}}` partial 展开。 */
function readModeFile(file: string): { id: string; body: string } {
	const normalized = readFileSync(join(modesDir, file), "utf-8").replace(/\r\n?/g, "\n");
	const end = normalized.indexOf("\n---", 3);
	const frontmatter = normalized.slice(4, end);
	const id = /^id:\s*(\S+)$/m.exec(frontmatter)?.[1];
	if (!id) throw new Error(`${file} 缺少 id`);
	const body = normalized
		.slice(end + 4)
		.replace(/^\{\{>\s*([a-z0-9-]+)\s*\}\}$/gm, (_match, name) =>
			readFileSync(join(modesDir, "partials", `${name}.md`), "utf-8").trim(),
		);
	return { id, body: body.trim() };
}

const modeFiles = readdirSync(modesDir)
	.filter((file) => file.endsWith(".md"))
	.sort()
	.map(readModeFile);

describe("mode 提示词与 .md 事实源", () => {
	it("生成产物覆盖全部 .md，且正文逐字一致", () => {
		expect(modeFiles.length).toBeGreaterThan(0);
		expect(MODE_PROMPTS.map((mode) => mode.id).sort()).toEqual(modeFiles.map((mode) => mode.id).sort());
		for (const { id, body } of modeFiles) {
			expect(getModePrompt(id), `mode ${id} 的 modes-data.ts 已过期，跑 bun run generate:agent-modes`).toBe(body);
		}
	});

	it("未知 / 未传 mode 不追加 mode block", () => {
		expect(getModePrompt(undefined)).toBe("");
		expect(getModePrompt("not-a-mode")).toBe("");
	});
});

describe("注册表校验入口", () => {
	it("isAgentMode 只接受注册表内的 id", () => {
		for (const mode of ALL_AGENT_MODES) expect(isAgentMode(mode)).toBe(true);
		expect(isAgentMode("not-a-mode")).toBe(false);
		expect(isAgentMode(undefined)).toBe(false);
		expect(isAgentMode(42)).toBe(false);
	});

	it("出厂默认模式在注册表内", () => {
		expect(isAgentMode(DEFAULT_AGENT_MODE)).toBe(true);
	});
});

describe("模式间只有提示词正文不同", () => {
	// 叙事、成品摆放、写代码底线纪律对所有模式一致；各写一遍会漂移，只能引用同一份 partial。
	// 交付物文件清单归 coding-agent 核心 guidelines，模式不得再写一份。
	const SHARED_PARTIALS = ["narration", "deliverables-placement", "code-discipline"];

	it.each(modeFiles.map((mode) => mode.id))("%s 模式不重复定义核心规则或人设层的内容", (id) => {
		const prompt = getModePrompt(id);
		// 交付物清单格式只由核心 DELIVERABLES_GUIDANCE 定义，两处各写一份曾导致标题格式与「前文能否写链接」互相矛盾。
		expect(prompt).not.toContain("## The Deliverables file list");
		// 个性归 persona；模式只描述沟通方式。
		expect(prompt).not.toContain("## Personality");
	});

	it.each(modeFiles.map((mode) => mode.id))("%s 模式点名可选工具时附带可用性前提", (id) => {
		const prompt = getModePrompt(id);
		if (prompt.includes("`ask_user_question`")) {
			expect(prompt).toContain("the `ask_user_question` tool is available");
		}
		expect(prompt).toContain("When the `progress` tool is available");
	});

	it.each(modeFiles.map((mode) => mode.id))("%s 模式引用全部共享 partial", (id) => {
		const raw = readFileSync(join(modesDir, `${id}.md`), "utf-8");
		for (const name of SHARED_PARTIALS) expect(raw, `${id}.md 缺少 {{> ${name}}}`).toContain(`{{> ${name}}}`);
	});
});

describe("mode 图标的样式扫描范围", () => {
	// 图标经 IPC 以运行时字符串下发，renderer 源码里没有字面量；而 Tailwind 的自动扫描以
	// vite root（src/renderer）为界，扫不到 src/main。漏掉 styles.css 里那条 @source，
	// 非默认模式的 iconify class 就不会进 CSS——打包后切换模式那一格是空的。
	const desktopRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
	const stylesPath = join(desktopRoot, "src", "renderer", "styles.css");
	const registryPath = join(desktopRoot, "src", "main", "agent-modes", "modes-data.ts");

	it("renderer 的 Tailwind @source 覆盖注册表生成文件", () => {
		const styles = readFileSync(stylesPath, "utf-8");
		const scanned = [...styles.matchAll(/^@source\s+"([^"]+)"\s*;/gm)].map(([, pattern]) =>
			resolve(dirname(stylesPath), pattern),
		);
		expect(scanned).toContain(registryPath);
	});

	it("注册表里每个模式的 icon 都写在被扫描的生成文件里", () => {
		const registry = readFileSync(registryPath, "utf-8");
		for (const mode of MODE_PROMPTS) {
			expect(registry, `${mode.id} 的 icon 不在 modes-data.ts`).toContain(mode.icon);
		}
	});
});

describe("与人设和项目指令的优先级衔接", () => {
	it("coding 模式的自主执行默认值让位于要求先确认的人设", () => {
		expect(getModePrompt("coding")).toContain(
			"When the user's persona or custom instructions ask you to confirm before acting, follow them instead of this default.",
		);
	});

	it("多解释时只在实质影响结果时提问，与 Autonomy 一致", () => {
		expect(getModePrompt("coding")).toContain(
			"If multiple interpretations would materially change the result, ask rather than silently picking one; otherwise pick the most reasonable one and state it.",
		);
	});

	it("写代码底线允许项目指令要求的重构", () => {
		for (const id of ALL_AGENT_MODES) {
			expect(getModePrompt(id)).toContain("unless the project's instruction files call for it");
		}
	});

	it("观察小节只在渲染了成品时出现，且标题跟随用户语言", () => {
		for (const id of ALL_AGENT_MODES) {
			const prompt = getModePrompt(id);
			expect(prompt).toContain("Skip this section when nothing was rendered.");
			expect(prompt).toContain("headed in the user's language");
		}
	});
});

describe("路径声明（方案 1.3）", () => {
	it("coding 模式声明 UI 工作默认走代码库，设计探索工具需用户明确要求", () => {
		const coding = getModePrompt("coding");
		expect(coding).toContain("## Default route for UI work");
		// 三条缺一不可：默认路线、设计工具的准入门槛、不得自行改道。
		expect(coding).toMatch(/UI and page work happens in the current codebase/);
		expect(coding).toMatch(/design-exploration tools/i);
		expect(coding).toMatch(/Never switch routes on your own/);
	});

	it("work 模式声明何时应转向代码实现", () => {
		const work = getModePrompt("work");
		expect(work).toContain("## When to Switch to the Code Route");
		expect(work).toMatch(/Switch to implementing inside the user's codebase/);
	});
});
