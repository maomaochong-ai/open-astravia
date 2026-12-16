/**
 * astravia_design_export 的对外合同：用户说导出 PDF 就只出 PDF、说导出图片就只出图片，文件落在
 * 当前目录且绝不覆盖；它不是检查工具，描述里要把检查指回 astravia_design_screenshot。
 *
 * 真实外部边界只有两处：离屏截图（captureMaterial）与宿主文件系统，都用假的代替。
 */
import type { PluginContext } from "@astravia-org/plugin-sdk";
import { strFromU8, unzipSync } from "fflate";
import { beforeEach, describe, expect, it, vi } from "vitest";

interface RenderTarget {
	port: number;
	frame: { id: string };
	frameError(id: string): string | null;
}

/** 假离屏渲染：记着渲染出了哪些图；failFrame 那一帧模拟截图超时。 */
const renderer = vi.hoisted(() => ({
	renders: [] as { frame: string; format: string; target: RenderTarget }[],
	failFrame: null as string | null,
}));
vi.mock("../src/materials/capture-material", () => ({
	captureMaterial: async (target: RenderTarget, format: string) => {
		if (target.frame.id === renderer.failFrame) throw new Error("Capture timed out before readyExpression");
		renderer.renders.push({ frame: target.frame.id, format, target });
		return {
			dataUrl: `data:image/${format};base64,${btoa(`${format}:${target.frame.id}`)}`,
			cssWidth: 390,
			cssHeight: 1600,
			pixelWidth: 780,
			pixelHeight: 3200,
		};
	},
}));

/**
 * 无画布执行的外部边界之一：租用引擎（真实实现会起 vite）。假引擎记着租过哪些设计、
 * 还有几份租用没还；release 不做幂等，多还一次 active 就会变成负数。
 */
const engine = vi.hoisted(() => ({
	leasedDirs: [] as string[],
	active: 0,
	lease: async (_ctx: unknown, dir: string) => {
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
// 另一处：宿主是否有离屏截图。
const offscreen = vi.hoisted(() => ({ supported: vi.fn(() => true) }));
vi.mock("../src/canvas/offscreen-raster", async (importOriginal) => ({
	...(await importOriginal<typeof import("../src/canvas/offscreen-raster")>()),
	offscreenRasterSupported: offscreen.supported,
}));

import { setCanvasController, setDisplayedConversation, setFrameError } from "../src/canvas/design-runtime";
import { EXPORT_TOOL_NAME, registerExportTool } from "../src/materials/export-tool";
import { resetSessionDesignsForTest } from "../src/astravia-design/design-target";
import { DESIGN_ONLY_TOOLS } from "../src/astravia-design/tool-gate";

interface Registration {
	name: string;
	description: string;
	parameters: { required?: string[]; properties: Record<string, unknown> };
	handler(context: {
		host: { fs: unknown };
		session: { id: string; cwd: string };
		trigger: { input: Record<string, unknown> };
	}): Promise<Record<string, unknown>>;
}

let tool: Registration;
/** 假宿主面板：记着被要求打开过哪些活动标签页。 */
const openedTabs: unknown[][] = [];
const openActivityTab = (...args: unknown[]) => {
	openedTabs.push(args);
};
const ctx = {
	agent: {
		registerTool: (registration: Registration) => {
			tool = registration;
			return { dispose: () => {} };
		},
	},
	ui: { openActivityTab, setActivityPanelWidth: vi.fn() },
	// 只读快照从这里读（与画布同一个 ctx.fs）：后台会话那份设计 /work/landing.astd。
	fs: {
		readFile: async (path: string) => {
			const content = LANDING_FILES[path];
			if (content === undefined) throw new Error(`missing: ${path}`);
			return { content, encoding: "utf8" };
		},
		readDir: async (path: string) =>
			path === "/work/landing.astd/frames"
				? [{ name: "hero.tsx", path: "/work/landing.astd/frames/hero.tsx", isDirectory: false }]
				: [],
		writeFile: vi.fn(async () => undefined),
	},
} as unknown as PluginContext;

const LANDING_FILES: Record<string, string> = {
	"/work/landing.astd/design.json": JSON.stringify({ version: 2, type: "astravia-design", frames: [] }),
	"/work/landing.astd/frames/hero.tsx":
		"export const frame = { width: 1440, height: 900, title: \"Hero\" };\nexport default function Hero() { return null; }",
};

/** 内存文件系统：记录写入，`existing` 里的路径视为已存在。 */
function memoryFs(existing: string[] = []) {
	const written = new Map<string, Uint8Array>();
	const taken = new Set(existing);
	return {
		written,
		fs: {
			stat: async (path: string) => (taken.has(path) || written.has(path) ? { size: 1, modifiedAt: 0, createdAt: 0 } : null),
			writeFile: async (path: string, content: string, encoding?: string) => {
				expect(encoding).toBe("base64");
				const binary = atob(content);
				written.set(path, Uint8Array.from(binary, (char) => char.charCodeAt(0)));
			},
		},
	};
}

function openCanvas(): void {
	// 用户正在看这个会话，画布开在同一项目：前台会话的工具复用画布（见 astravia-design/design-target）。
	setDisplayedConversation({ id: "session-1", cwd: "/work/" });
	setCanvasController({
		cwd: "/work/",
		port: 4321,
		captureFrame: async () => "",
		resolveNoteElements: async () => [],
		openDesign: () => {},
		notes: {} as never,
		session: {
			name: "checkout",
			astraviaDesignPath: "/work/checkout.astd",
			dirPath: "/work/checkout.astd",
			manifest: {
				version: 2,
				frames: [
					// 画布顺序：cart 在 login 左边，所以默认导出顺序是 cart → login。
					{ id: "login", file: "frames/login.tsx", x: 500, y: 0, width: 390, height: 844, title: "Login" },
					{ id: "cart", file: "frames/cart.tsx", x: 0, y: 0, width: 390, height: 844, title: "Cart / 购物车" },
				],
			},
		} as never,
	});
}

function call(input: Record<string, unknown>, fs: unknown = memoryFs().fs) {
	return tool.handler({ host: { fs }, session: { id: "session-1", cwd: "/work/" }, trigger: { input } });
}

beforeEach(() => {
	setCanvasController(null);
	resetSessionDesignsForTest();
	openedTabs.length = 0;
	engine.leasedDirs.length = 0;
	engine.active = 0;
	offscreen.supported.mockReset().mockReturnValue(true);
	renderer.renders.length = 0;
	renderer.failFrame = null;
	registerExportTool(ctx, { scopeUse: ["project", "conversation"] });
});

describe("用户要求导出时", () => {
	it("导出 PDF 只渲染 PDF：一份文件落在当前目录，一帧一页、按画布顺序", async () => {
		openCanvas();
		const { fs, written } = memoryFs();
		const result = await call({ format: "pdf" }, fs);

		expect(result).toMatchObject({ ok: true, format: "pdf", path: "/work/checkout-frames.pdf", pages: 2, frames: ["cart", "login"] });
		expect([...written.keys()]).toEqual(["/work/checkout-frames.pdf"]);
		// 只截了 PDF 需要的 jpeg，每帧一次——没有顺手再出一份图片。
		expect(renderer.renders.map(({ frame, format }) => [frame, format])).toEqual([
			["cart", "jpeg"],
			["login", "jpeg"],
		]);
		const pdf = strFromU8(written.get("/work/checkout-frames.pdf") ?? new Uint8Array());
		expect(pdf).toContain("/Count 2");
		expect(pdf).toContain("/MediaBox [0 0 390.00 1600.00]");
	});

	it("导出图片只渲染图片：每帧一张 png 放进当前目录下的子目录", async () => {
		openCanvas();
		const { fs, written } = memoryFs();
		const result = await call({ format: "images" }, fs);

		expect(result).toMatchObject({
			ok: true,
			format: "images",
			path: "/work/checkout-frames",
			files: [
				{ frame: "cart", path: "/work/checkout-frames/01-Cart - 购物车.png" },
				{ frame: "login", path: "/work/checkout-frames/02-Login.png" },
			],
		});
		expect(renderer.renders.map(({ format }) => format)).toEqual(["png", "png"]);
		expect([...written.keys()].some((path) => path.endsWith(".pdf"))).toBe(false);
		expect(strFromU8(written.get("/work/checkout-frames/02-Login.png") ?? new Uint8Array())).toBe("png:login");
		// 不打 zip：落在工作区里的是能直接打开的图片。
		expect(() => unzipSync(written.get("/work/checkout-frames/02-Login.png") ?? new Uint8Array())).toThrow();
	});

	it("只导出用户点名的画框，并保持点名的顺序", async () => {
		openCanvas();
		const result = await call({ format: "pdf", frames: ["login", "cart", "login"] });
		expect(result).toMatchObject({ ok: true, frames: ["login", "cart"] });
	});

	it("同名文件已存在时另起名字，不覆盖用户目录里的东西", async () => {
		openCanvas();
		const { fs, written } = memoryFs(["/work/checkout-frames.pdf", "/work/checkout-frames-2.pdf", "/work/checkout-frames"]);
		await expect(call({ format: "pdf" }, fs)).resolves.toMatchObject({ path: "/work/checkout-frames-3.pdf" });
		await expect(call({ format: "images" }, fs)).resolves.toMatchObject({ path: "/work/checkout-frames-2" });
		expect(written.has("/work/checkout-frames.pdf")).toBe(false);
	});
});

describe("出错时", () => {
	it("没给格式就拒绝，而不是两种都导", async () => {
		openCanvas();
		const result = await call({});
		expect(result).toMatchObject({ ok: false });
		expect(renderer.renders).toEqual([]);
	});

	it("未知画框列出可用的 id，不截任何图", async () => {
		openCanvas();
		const result = await call({ format: "images", frames: ["nope"] });
		expect(result.ok).toBe(false);
		expect(String(result.error)).toContain("Available frames: login, cart");
		expect(renderer.renders).toEqual([]);
	});

	it("某一帧截图失败时点名那一帧，且不写出半份产物", async () => {
		openCanvas();
		renderer.failFrame = "login";
		const { fs, written } = memoryFs();
		const result = await call({ format: "images" }, fs);
		expect(result).toMatchObject({ ok: false, retryable: true });
		expect(String(result.error)).toContain('frame "login"');
		expect(written.size).toBe(0);
	});

});

/**
 * 同时开着几个会话：用户在看 checkout 那个会话（画布开着 checkout），另一个会话在后台
 * 做 landing。后台会话导出时既不能导成 checkout，也不能去抢开画布，要不挂画布地渲染。
 */
describe("后台会话导出", () => {
	const background = (input: Record<string, unknown>, fs: unknown) =>
		tool.handler({ host: { fs }, session: { id: "session-2", cwd: "/work/" }, trigger: { input } });

	it("导出自己那份设计：引擎按租用启动、离屏出图，用完释放，不碰面板", async () => {
		openCanvas();
		setFrameError("hero", "画布那份设计的同名帧坏了");
		const { fs, written } = memoryFs();

		const result = await background({ format: "images", design: "/work/landing.astd" }, fs);

		expect(result).toMatchObject({ ok: true, format: "images", frames: ["hero"] });
		expect(engine.leasedDirs).toEqual(["/work/landing.astd"]);
		const { target } = renderer.renders[0];
		expect(target.port).toBe(5555);
		// 画布记下的帧错误属于 checkout，不能报到 landing 的同名帧上。
		expect(target.frameError("hero")).toBeNull();
		expect([...written.keys()]).toEqual(["/work/landing-frames/01-Hero.png"]);
		// 租用恰好还了一次：服务器交回给闲置回收，没有多扣。
		expect(engine.active).toBe(0);
		expect(openedTabs).toEqual([]);
		// 只读快照不写 design.json，画布随后打开这份设计时才不会和它抢着写。
		expect((ctx.fs.writeFile as ReturnType<typeof vi.fn>).mock.calls).toEqual([]);
		setFrameError("hero", null);
	});

	it("后台会话没指定、项目里又有多份设计时，要求传 design 而不是导出画布上那份", async () => {
		openCanvas();
		const fs = {
			...memoryFs().fs,
			listFilesRecursive: async () => [
				{ path: "/work/checkout.astd/design.json", relPath: "checkout.astd/design.json", name: "design.json" },
				{ path: "/work/landing.astd/design.json", relPath: "landing.astd/design.json", name: "design.json" },
			],
		};

		const result = await background({ format: "pdf" }, fs);

		expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/pass `design`/) });
		expect(renderer.renders).toEqual([]);
		expect(engine.leasedDirs).toEqual([]);
	});

	it("会话指定过一次设计后，之后不带 design 也继续导出那一份", async () => {
		openCanvas();
		const fs = {
			...memoryFs().fs,
			listFilesRecursive: async () => [
				{ path: "/work/checkout.astd/design.json", relPath: "checkout.astd/design.json", name: "design.json" },
				{ path: "/work/landing.astd/design.json", relPath: "landing.astd/design.json", name: "design.json" },
			],
		};
		await background({ format: "pdf", design: "/work/landing.astd" }, fs);
		renderer.renders.length = 0;

		const again = await background({ format: "pdf" }, fs);

		expect(again).toMatchObject({ ok: true, frames: ["hero"] });
		expect(renderer.renders.map(({ target }) => target.port)).toEqual([5555]);
	});

	it("旧宿主没有离屏截图时说清楚要打开画布，而不是一直让 agent 重试", async () => {
		offscreen.supported.mockReturnValue(false);

		const result = await background({ format: "pdf", design: "/work/landing.astd" }, memoryFs().fs);

		expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/open this conversation and the Design tab/) });
		expect(result).not.toHaveProperty("retryable");
		expect(engine.leasedDirs).toEqual([]);
	});

	it("用户正在看的会话仍然导出画布上那份，沿用画布的引擎", async () => {
		openCanvas();
		const result = await call({ format: "pdf" });
		expect(result).toMatchObject({ ok: true });
		expect(renderer.renders[0].target.port).toBe(4321);
		expect(engine.leasedDirs).toEqual([]);
	});
});

describe("工具合同", () => {
	it("格式必填且二选一；描述写明只导一种、检查走 astravia_design_screenshot", () => {
		expect(tool.name).toBe(EXPORT_TOOL_NAME);
		expect(tool.parameters.required).toEqual(["format"]);
		expect(tool.parameters.properties.format).toMatchObject({ enum: ["pdf", "images"] });
		expect(tool.description).toMatch(/ONE format per request/);
		expect(tool.description).toMatch(/Never produce both/);
		expect(tool.description).toMatch(/Do NOT use for design verification[^\n]*astravia_design_screenshot/);
		expect(tool.description).toMatch(/\bOnly for\b/);
	});

	it("只在设计语境里出现（与其余设计工具同一道闸）", () => {
		expect(DESIGN_ONLY_TOOLS).toContain(EXPORT_TOOL_NAME);
	});
});
