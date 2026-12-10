/**
 * 重工具的反向触发描述（改造方案 1.1）。
 *
 * 这些工具会在用户工作区里建目录树、跑 npm、覆盖文件，而它们的适用场景与「在现有
 * 代码库里写页面」只隔一层意思。描述里没有明确的排除段时，模型只能靠工具名猜，
 * 误调的代价是用户工作区多出一棵没人要的目录。
 */
import type { PluginContext } from "@astravia-org/plugin-sdk";
import { beforeAll, describe, expect, it } from "vitest";
import { registerDesignTools } from "../src/tools";

interface Registration {
	name: string;
	description?: string;
	parameters?: {
		properties?: Record<string, unknown>;
		required?: string[];
	};
}

const descriptions = new Map<string, string>();
const parameters = new Map<string, Registration["parameters"]>();

beforeAll(() => {
	const ctx = {
		agent: {
			registerTool: (registration: Registration) => {
				descriptions.set(registration.name, registration.description ?? "");
				parameters.set(registration.name, registration.parameters);
				return { dispose: () => {} };
			},
		},
	} as unknown as PluginContext;
	registerDesignTools(ctx);
});

/** 会写工作区、跑 npm 或覆盖既有文件的工具，逐个点名而不是「全部」——只读工具不该被这条规则绑住。 */
const HEAVY_TOOLS = [
	"astravia_design_create",
	"astravia_design_screenshot",
	"astravia_design_status",
	"astravia_design_install",
	"astravia_design_notes",
	"astravia_design_restore",
	"astravia_design_export",
	"astravia_design_direction",
	"astravia_design_assets",
] as const;

describe("重工具描述", () => {
	it.each(HEAVY_TOOLS)("%s 带排除场景与唯一正当场景", (name) => {
		const description = descriptions.get(name);
		expect(description, `${name} 没有注册`).toBeDefined();
		expect(description).toMatch(/\bDo NOT use\b/);
		expect(description).toMatch(/\bOnly for\b/);
	});

	it("astravia_design_create 明确把「已有代码库里写代码」排除掉", () => {
		const description = descriptions.get("astravia_design_create") ?? "";
		expect(description).toMatch(/existing codebase/);
		// 排除段必须给出替代做法，否则模型只知道不能用这个，不知道该走哪条路。
		expect(description).toMatch(/implement the page directly in that repo's own framework instead/);
	});

	it("astravia_design_create 的描述对任何 agent 都带着先读 skill 的要求和八荣八耻", () => {
		// 大多数人用默认 agent，不会选「设计师」；工具描述每轮都在系统提示里，是它们唯一一定读到的地方。
		const description = descriptions.get("astravia_design_create") ?? "";
		expect(description).toMatch(/load it first/);
		expect(description).toMatch(/Core principles/);
		expect(description).toMatch(/only the user's words outrank them/);
	});

	it("astravia_design_notes 明确排除「与设计无关的收尾习惯」", () => {
		// 真实故障：普通前端改页面时，agent 每轮结尾照旧补一发 astravia_design_notes。
		// 工具表闸门（astravia-design/tool-gate）是硬防线，描述这条是软防线，两条都要在。
		const description = descriptions.get("astravia_design_notes") ?? "";
		expect(description).toMatch(/end-of-turn habit/);
		expect(description).toMatch(/touched no \.astd design/);
	});

	it("astravia_design_screenshot 保留单帧合同并提供批量与全量选择", () => {
		const screenshot = parameters.get("astravia_design_screenshot");
		expect(screenshot?.properties).toMatchObject({
			frame: { type: "string" },
			frames: { type: "array", minItems: 1, maxItems: 12 },
			all: { type: "boolean" },
		});
		expect(screenshot?.required).toBeUndefined();
		expect(descriptions.get("astravia_design_screenshot")).toMatch(/contact-sheet path to Read once/);
	});
});
