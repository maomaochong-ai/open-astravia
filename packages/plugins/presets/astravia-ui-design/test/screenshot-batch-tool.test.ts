import type {
	PluginAgentToolHandler,
	PluginAgentToolRegistration,
	PluginContext,
	PluginFsApi,
} from "@astravia-org/plugin-sdk";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

/** 源码检查（会跑 tsc）换成假的：记着检查过哪些设计目录，结果总是没问题。 */
const sourceChecks = vi.hoisted(() => ({ dirs: [] as string[] }));

vi.mock("../src/astravia-design/inspect", async (importOriginal) => {
	const original = await importOriginal<typeof import("../src/astravia-design/inspect")>();
	return {
		...original,
		inspectIssues: async (_ctx: unknown, _fs: unknown, dirPath: string) => {
			sourceChecks.dirs.push(dirPath);
			return [];
		},
	};
});

// 无画布执行的外部边界：离屏截图与租用引擎（真实实现会起 vite）。
/** 假离屏窗口：记着渲染过哪些请求。 */
const offscreen = vi.hoisted(() => ({
	supported: vi.fn(() => false),
	renders: [] as { port: number; frameId: string; width: number; height: number }[],
	capture: async (request: { port: number; frameId: string; width: number; height: number }) => {
		offscreen.renders.push(request);
		return {
			dataUrl: `data:image/jpeg;base64,${btoa(`${request.port}:${request.frameId}`)}`,
			probe: null,
		};
	},
}));
vi.mock("../src/canvas/offscreen-raster", async (importOriginal) => ({
	...(await importOriginal<typeof import("../src/canvas/offscreen-raster")>()),
	offscreenRasterSupported: offscreen.supported,
	captureFrameOffscreen: offscreen.capture,
}));
/**
 * 假引擎：记着租过哪些设计、还有几份租用没还；release 不做幂等，多还一次 active 就成负数。
 * failNext 模拟下一次启动失败。
 */
const engine = vi.hoisted(() => ({
	leasedDirs: [] as string[],
	active: 0,
	failNext: null as Error | null,
	lease: async (_ctx: unknown, dir: string) => {
		const failure = engine.failNext;
		engine.failNext = null;
		if (failure) throw failure;
		engine.leasedDirs.push(dir);
		engine.active += 1;
		return {
			port: 5555,
			release: () => {
				engine.active -= 1;
			},
		};
	},
}));
vi.mock("../src/engine/engine-manager", async (importOriginal) => ({
	...(await importOriginal<typeof import("../src/engine/engine-manager")>()),
	leaseDesignServer: engine.lease,
}));

import { setCanvasController, setDisplayedConversation } from "../src/canvas/design-runtime";
import { registerDesignTools } from "../src/tools";

let screenshotHandler: PluginAgentToolHandler<{ frame?: string; frames?: string[]; all?: boolean }>;
/** 假画布 iframe：记着截过哪些帧。 */
const canvasShots: string[] = [];
const captureFrame = async (frameId: string) => {
	canvasShots.push(frameId);
	return `data:image/jpeg;base64,${frameId.toUpperCase()}`;
};

/** 假宿主面板：记着被要求打开过哪些活动标签页。 */
const openedTabs: unknown[][] = [];
const openActivityTab = (...args: unknown[]) => {
	openedTabs.push(args);
};
const LANDING = "C:/work/landing.astd";
/** 后台会话那份设计的源码，只读快照从 ctx.fs 读（与画布同一个 fs）。 */
const landingFiles = new Map([
	[`${LANDING}/design.json`, JSON.stringify({ version: 2, type: "astravia-design", frames: [] })],
	[`${LANDING}/frames/hero.tsx`, 'export const frame = { width: 1440, height: 900, title: "Hero" };\nexport default function Hero() { return <div /> }'],
	[`${LANDING}/theme.css`, "@theme {}"],
	[`${LANDING}/package.json`, "{}"],
]);
const writes: string[] = [];
const memoryFs = (files: Map<string, string>) =>
	({
		readDir: async (dirPath: string) => {
			if (dirPath.endsWith("/.snapshots")) return [];
			return [...files.keys()]
				.filter((path) => path.startsWith(`${dirPath}/`) && !path.slice(dirPath.length + 1).includes("/"))
				.map((path) => ({ name: path.slice(dirPath.length + 1), path, isDirectory: false, size: 1, modifiedAt: 1 }));
		},
		readFile: async (path: string) => {
			const content = files.get(path);
			if (content === undefined) throw new Error(`missing: ${path}`);
			return { content, encoding: "utf8" as const };
		},
		writeFile: async (path: string) => {
			writes.push(path);
		},
		stat: async () => null,
		watchDirectory: () => ({ dispose() {} }),
	}) as unknown as PluginFsApi;

beforeEach(() => {
	sourceChecks.dirs.length = 0;
	canvasShots.length = 0;
	openedTabs.length = 0;
	offscreen.supported.mockReset().mockReturnValue(false);
	offscreen.renders.length = 0;
	engine.leasedDirs.length = 0;
	engine.active = 0;
	engine.failNext = null;
	writes.length = 0;
	// 用户正在看这个会话，画布开在同一项目：前台会话的工具复用画布（见 astravia-design/design-target）。
	setDisplayedConversation({ id: "session-1", cwd: "C:/work" });
	setCanvasController({
		cwd: "C:/work",
		port: 4321,
		captureFrame,
		session: {
			astraviaDesignPath: "C:/work/design.astd",
			dirPath: "C:/work/design.astd",
			manifest: {
				version: 1,
				type: "astravia-design",
				canvas: { x: 0, y: 0, zoom: 1 },
				frames: [
					{
						id: "login",
						file: "frames/login.tsx",
						x: 0,
						y: 0,
						width: 390,
						height: 844,
						title: "Login",
						meta: { width: 390, height: 844, title: "Login" },
					},
					{
						id: "detail",
						file: "frames/detail.tsx",
						x: 430,
						y: 0,
						width: 390,
						height: 844,
						title: "Detail",
						meta: { width: 390, height: 844, title: "Detail" },
					},
				],
			},
		} as never,
		notes: { notes: [] } as never,
		resolveNoteElements: vi.fn(),
		openDesign: vi.fn(),
	});
	const ctx = {
		agent: {
			registerTool: (registration: PluginAgentToolRegistration) => {
				if (registration.name === "astravia_design_screenshot") {
					screenshotHandler = registration.handler as typeof screenshotHandler;
				}
				return { dispose: () => {} };
			},
		},
		ui: { openActivityTab, setActivityPanelWidth: vi.fn() },
		fs: memoryFs(landingFiles),
	} as unknown as PluginContext;
	registerDesignTools(ctx);
});

afterEach(() => setCanvasController(null));

it("checks sources once and captures every member of one batch", async () => {
	const files = new Map([
		["C:/work/design.astd/frames/login.tsx", "export default function Login() { return <div /> }"] ,
		["C:/work/design.astd/frames/detail.tsx", "export default function Detail() { return <div /> }"] ,
		["C:/work/design.astd/theme.css", "@theme {}"],
		["C:/work/design.astd/package.json", "{}"],
	]);
	const writes: string[] = [];
	const fs = {
		readDir: async (dirPath: string) => {
			if (dirPath.endsWith("/.snapshots")) return [];
			return [...files.keys()]
				.filter((path) => path.startsWith(`${dirPath}/`) && !path.slice(dirPath.length + 1).includes("/"))
				.map((path) => ({
					name: path.slice(dirPath.length + 1),
					path,
					isDirectory: false,
					size: 1,
					modifiedAt: 1,
				}));
		},
		readFile: async (path: string) => {
			const content = files.get(path);
			if (content === undefined) throw new Error(`missing: ${path}`);
			return { content, encoding: "utf8" as const };
		},
		writeFile: async (path: string) => {
			writes.push(path);
		},
		stat: async () => null,
	} as unknown as PluginFsApi;

	const result = (await screenshotHandler({
		host: { fs },
		session: { id: "session-1", cwd: "C:/work" },
		trigger: { input: { frames: ["login", "detail"] } },
	} as never)) as {
		ok: boolean;
		frames: { frame: string; path: string }[];
	};

	expect(result.ok).toBe(true);
	expect(result.frames.map((frame) => frame.frame)).toEqual(["login", "detail"]);
	// 一批只检查一次源码，然后两帧都截到。
	expect(sourceChecks.dirs).toEqual(["C:/work/design.astd"]);
	expect([...canvasShots].sort()).toEqual(["detail", "login"]);
	expect(writes.filter((path) => path.includes("/.snapshots/")).length).toBeGreaterThanOrEqual(2);
});

// 同时开着两个会话：用户在看 session-1（画布开着 design.astd），session-2 在后台做 landing。
it("后台会话截自己那份设计：不挂画布、离屏渲染，结果落在自己的设计里，不碰面板", async () => {
	offscreen.supported.mockReturnValue(true);

	const result = (await screenshotHandler({
		host: { fs: memoryFs(landingFiles) },
		session: { id: "session-2", cwd: "C:/work" },
		trigger: { input: { frame: "hero", design: LANDING } },
	} as never)) as { ok: boolean; path: string; cards: { props: Record<string, unknown> }[] };

	expect(result.ok).toBe(true);
	expect(result.path.startsWith(`${LANDING}/.snapshots/`)).toBe(true);
	expect(engine.leasedDirs).toEqual([LANDING]);
	expect(offscreen.renders).toEqual([expect.objectContaining({ port: 5555, frameId: "hero", width: 1440, height: 900 })]);
	expect(canvasShots).toEqual([]);
	// 租用恰好还了一次。
	expect(engine.active).toBe(0);
	expect(openedTabs).toEqual([]);
	// 只读快照不写 design.json：画布随后打开 landing 时不会和它抢着写。
	expect(writes.filter((path) => path.endsWith("/design.json"))).toEqual([]);
});

it("后台会话截不存在于自己设计里的帧时，按自己设计的帧报错，而不是画布那份", async () => {
	offscreen.supported.mockReturnValue(true);

	const result = (await screenshotHandler({
		host: { fs: memoryFs(landingFiles) },
		session: { id: "session-2", cwd: "C:/work" },
		trigger: { input: { frame: "login", design: LANDING } },
	} as never)) as { ok: boolean; error: string };

	expect(result.ok).toBe(false);
	expect(result.error).toMatch(/Available frames: hero/);
});

it("引擎起不来时如实报错并允许重试", async () => {
	offscreen.supported.mockReturnValue(true);
	engine.failNext = new Error("npm install failed");

	const result = (await screenshotHandler({
		host: { fs: memoryFs(landingFiles) },
		session: { id: "session-2", cwd: "C:/work" },
		trigger: { input: { frame: "hero", design: LANDING } },
	} as never)) as { ok: boolean; retryable: boolean; error: string };

	expect(result).toMatchObject({ ok: false, retryable: true });
	expect(result.error).toMatch(/npm install failed/);
});

it("旧宿主上后台会话截图直接说明要打开画布，不再请求打开后让 agent 空转重试", async () => {
	const result = (await screenshotHandler({
		host: { fs: memoryFs(landingFiles) },
		session: { id: "session-2", cwd: "C:/work" },
		trigger: { input: { frame: "hero", design: LANDING } },
	} as never)) as { ok: boolean; error: string };

	expect(result.ok).toBe(false);
	expect(result).not.toHaveProperty("retryable");
	expect(result.error).toMatch(/open this conversation and the Design tab/);
	expect(openedTabs).toEqual([]);
	expect(engine.leasedDirs).toEqual([]);
});
