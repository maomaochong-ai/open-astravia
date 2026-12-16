/**
 * 设计工具的可见性闸门。
 *
 * 回归的是一个具体故障：用户在自己的代码仓库里改前端页面，agent 每一轮结尾仍会
 * 调一次 astravia_design_notes（skill 的收尾自检把它带出来），而工作区里根本没有 .astd，
 * 调用注定报错。工具表本身是这条防线的硬边界。
 */
import type { PluginContext, PluginFsFileRef } from "@astravia-org/plugin-sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setCanvasController } from "../src/canvas/design-runtime";
import { resetDesignPresence, setDesignPresence } from "../src/astravia-design/design-presence";
import { DESIGN_ONLY_TOOLS, registerToolGate } from "../src/astravia-design/tool-gate";

interface Provider {
	id: string;
	handler: (context: { session: { cwd: string } }) => Promise<unknown>;
}

function ref(relPath: string): PluginFsFileRef {
	const name = relPath.split("/").pop() ?? relPath;
	return { name, path: `/proj/${relPath}`, relPath } as PluginFsFileRef;
}

function harness(files: PluginFsFileRef[]) {
	let listCalls = 0;
	const providers: Provider[] = [];
	const ctx = {
		fs: {
			listFilesRecursive: async () => {
				listCalls += 1;
				return files;
			},
		},
		agent: {
			registerSystemPromptProvider: (provider: Provider) => {
				providers.push(provider);
				return { dispose: () => {} };
			},
		},
	} as unknown as PluginContext;
	registerToolGate(ctx);
	return {
		provider: providers[0],
		listCalls: () => listCalls,
	};
}

async function run(provider: Provider, cwd = "/proj"): Promise<{ toolName: string; enabled: boolean }[]> {
	return (await provider.handler({ session: { cwd } })) as { toolName: string; enabled: boolean }[];
}

beforeEach(() => {
	resetDesignPresence();
	setCanvasController(null);
});

afterEach(() => {
	resetDesignPresence();
	setCanvasController(null);
});

describe("设计工具闸门", () => {
	it("纯代码仓库里关掉全部设计专用工具", async () => {
		const { provider } = harness([ref("src/pages/home.tsx"), ref("package.json")]);
		const effects = await run(provider);
		expect(effects.map((effect) => effect.toolName)).toEqual([...DESIGN_ONLY_TOOLS]);
		expect(effects.every((effect) => effect.enabled)).toBe(false);
		// 入口工具不能被关掉，否则没有设计的会话再也建不出设计。
		expect(effects.some((effect) => effect.toolName === "astravia_design_create")).toBe(false);
	});

	it("工作区里有设计稿就放行", async () => {
		const { provider } = harness([ref("src/pages/home.tsx"), ref("landing.astd/design.json")]);
		const effects = await run(provider);
		expect(effects.every((effect) => effect.enabled)).toBe(true);
	});

	it("本项目的画布开着时不管工作区扫描结果都放行", async () => {
		const { provider, listCalls } = harness([ref("src/pages/home.tsx")]);
		setCanvasController({ cwd: "/proj" } as never);
		const effects = await run(provider);
		expect(effects.every((effect) => effect.enabled)).toBe(true);
		expect(listCalls()).toBe(0);
	});

	// 同时开着几个会话：别的项目里的画布不该让纯代码仓库的会话冒出设计工具。
	it("别的项目的画布开着时，这边仍按工作区扫描结果决定", async () => {
		const { provider } = harness([ref("src/pages/home.tsx")]);
		setCanvasController({ cwd: "/other-project" } as never);
		const effects = await run(provider);
		expect(effects.every((effect) => !effect.enabled)).toBe(true);
	});

	it("同一 cwd 只扫一次工作区", async () => {
		const { provider, listCalls } = harness([ref("src/pages/home.tsx")]);
		await run(provider);
		await run(provider);
		expect(listCalls()).toBe(1);
	});

	it("会话中途建出设计后下一轮就放行", async () => {
		const { provider } = harness([ref("src/pages/home.tsx")]);
		expect((await run(provider)).every((effect) => effect.enabled)).toBe(false);
		// astravia_design_create 落盘后喂进来的结论。
		setDesignPresence("/proj", true);
		expect((await run(provider)).every((effect) => effect.enabled)).toBe(true);
	});

	it("列举失败按没有设计处理", async () => {
		const providers: Provider[] = [];
		const ctx = {
			fs: {
				listFilesRecursive: async () => {
					throw new Error("denied");
				},
			},
			agent: {
				registerSystemPromptProvider: (provider: Provider) => {
					providers.push(provider);
					return { dispose: () => {} };
				},
			},
		} as unknown as PluginContext;
		registerToolGate(ctx);
		expect((await run(providers[0])).every((effect) => effect.enabled)).toBe(false);
	});

	it("设计语境里把八荣八耻注入系统提示，普通代码仓库里不注入（任何 agent 都生效）", async () => {
		const providers: Provider[] = [];
		const files = [ref("src/pages/home.tsx")];
		const ctx = {
			fs: { listFilesRecursive: async () => files },
			agent: {
				registerSystemPromptProvider: (provider: Provider) => {
					providers.push(provider);
					return { dispose: () => {} };
				},
			},
		} as unknown as PluginContext;
		registerToolGate(ctx);
		const principles = providers.find((provider) => provider.id === "astravia-design-core-principles");
		expect(principles).toBeDefined();
		expect(await run(principles as Provider)).toEqual([]);
		setDesignPresence("/proj", true);
		const [operation] = (await run(principles as Provider)) as unknown as { type: string; block: { id: string; content: string } }[];
		expect(operation.type).toBe("addBlock");
		// 插件只能改自己名下的块。
		expect(operation.block.id).toMatch(/^plugin\.astravia-ui-design\./);
		expect(operation.block.content).toContain("Core principles: the eight prides and shames");
		expect(operation.block.content).toMatch(/Only the user's words outrank them/);
		expect(operation.block.content).not.toContain("You are the visual design specialist");
	});
});

