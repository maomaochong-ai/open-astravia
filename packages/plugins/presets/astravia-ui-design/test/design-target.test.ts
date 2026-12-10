/**
 * 设计工具按会话找目标设计：同时开着几个会话时，后台会话的工具操作自己那份设计，
 * 不拿用户画布上（别的会话）那份；用户正在看的会话仍然跟着画布走。
 */
import type { PluginContext } from "@astravia-org/plugin-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setCanvasController, setDisplayedConversation, setFrameError } from "../src/canvas/design-runtime";
import { setPluginCtx } from "../src/plugin-context";
import {
	frameErrorOf,
	noteCanvasOpened,
	openDesignTarget,
	rememberSessionDesign,
	resetSessionDesignsForTest,
	resolveAstraviaDesignPathForSession,
	sessionDesignOf,
} from "../src/astravia-design/design-target";

const CHECKOUT = "/work/checkout.astd";
const LANDING = "/work/landing.astd";
const FOREGROUND = { id: "session-a", cwd: "/work" };
const BACKGROUND = { id: "session-b", cwd: "/work" };

function workspace(designs: readonly string[]) {
	return {
		listFilesRecursive: vi.fn(async () =>
			designs.map((path) => ({
				path: `${path}/design.json`,
				relPath: `${path.slice("/work/".length)}/design.json`,
				name: "design.json",
			})),
		),
	} as unknown as PluginContext["fs"];
}

/** 用户在看 session-a，画布开着 checkout。 */
function canvasShowing(astraviaDesignPath: string, cwd = "/work"): void {
	setDisplayedConversation(FOREGROUND);
	setCanvasController({
		cwd,
		port: 4321,
		session: { astraviaDesignPath, dirPath: astraviaDesignPath, manifest: { frames: [] } },
		notes: { notes: [] },
		captureFrame: async () => "",
		resolveNoteElements: async () => [],
		openDesign: () => {},
	} as never);
}

beforeEach(() => resetSessionDesignsForTest());
afterEach(() => {
	setCanvasController(null);
	setDisplayedConversation(null);
});

describe("目标设计解析", () => {
	const both = () => workspace([CHECKOUT, LANDING]);

	it("后台会话用自己建的那份，不用画布上别的会话那份", async () => {
		canvasShowing(CHECKOUT);
		rememberSessionDesign(BACKGROUND.id, LANDING);
		expect(await resolveAstraviaDesignPathForSession(both(), BACKGROUND)).toBe(LANDING);
	});

	it("用户在画布下拉里换了设计，前台会话的目标跟着换", async () => {
		rememberSessionDesign(FOREGROUND.id, LANDING);
		canvasShowing(CHECKOUT);
		noteCanvasOpened("/work", CHECKOUT);
		expect(await resolveAstraviaDesignPathForSession(both(), FOREGROUND)).toBe(CHECKOUT);
	});

	// 同一项目的几个会话共用一块画布：刚切到 B 时画布还停在 A 的设计上。
	it("刚切到同项目的另一个会话、画布还没跟过来时，工具仍操作这个会话自己那份", async () => {
		canvasShowing(CHECKOUT);
		rememberSessionDesign(BACKGROUND.id, LANDING);
		setDisplayedConversation(BACKGROUND);
		expect(await resolveAstraviaDesignPathForSession(both(), BACKGROUND)).toBe(LANDING);
		// 切换会话时画布据此换到 B 的设计（index.tsx 的 conversation-changed）。
		expect(sessionDesignOf(BACKGROUND.id)).toBe(LANDING);
	});

	it("别的项目里画布打开设计，不改写这个项目会话的记录", () => {
		setDisplayedConversation(FOREGROUND);
		noteCanvasOpened("/other", "/other/x.astd");
		expect(sessionDesignOf(FOREGROUND.id)).toBeNull();
	});

	it("以宿主判断的「在用户眼前」为准：团队成员的会话 id 与插件收到的团队 id 不同也算前台", async () => {
		canvasShowing(CHECKOUT);
		setDisplayedConversation({ id: "team-1", cwd: "/work" });
		setPluginCtx({ ui: { isSessionInView: (id: string) => id === "member-1" } } as unknown as PluginContext);
		try {
			expect(await resolveAstraviaDesignPathForSession(both(), { id: "member-1", cwd: "/work" })).toBe(CHECKOUT);
			await expect(resolveAstraviaDesignPathForSession(both(), { id: "member-2", cwd: "/work" })).rejects.toThrow(/pass `design`/);
		} finally {
			setPluginCtx(null as unknown as PluginContext);
		}
	});

	it("前台跟随画布解析出的设计记到会话名下，转到后台后仍是这一份", async () => {
		canvasShowing(CHECKOUT);
		await resolveAstraviaDesignPathForSession(both(), FOREGROUND);
		// 用户切去看别的会话，画布换成了 landing。
		setDisplayedConversation(BACKGROUND);
		canvasShowing(LANDING);
		setDisplayedConversation(BACKGROUND);
		expect(await resolveAstraviaDesignPathForSession(both(), FOREGROUND)).toBe(CHECKOUT);
	});

	it("后台会话没认领过设计、项目里又有多份时，报错要 design 而不是猜画布上那份", async () => {
		canvasShowing(CHECKOUT);
		await expect(resolveAstraviaDesignPathForSession(both(), BACKGROUND)).rejects.toThrow(/pass `design`/);
	});

	it("项目里只有一份时直接用它", async () => {
		expect(await resolveAstraviaDesignPathForSession(workspace([LANDING]), BACKGROUND)).toBe(LANDING);
	});

	it("显式 design 优先于一切，并记到会话名下", async () => {
		canvasShowing(CHECKOUT);
		expect(await resolveAstraviaDesignPathForSession(both(), FOREGROUND, LANDING)).toBe(LANDING);
		setDisplayedConversation(BACKGROUND);
		expect(await resolveAstraviaDesignPathForSession(both(), FOREGROUND)).toBe(LANDING);
	});

	it("别的项目的画布不算数，即使会话在前台", async () => {
		canvasShowing("/other/x.astd", "/other");
		setDisplayedConversation(FOREGROUND);
		expect(await resolveAstraviaDesignPathForSession(workspace([LANDING]), FOREGROUND)).toBe(LANDING);
	});

	it("记下的设计已被删掉时退回按项目解析", async () => {
		rememberSessionDesign(BACKGROUND.id, "/work/deleted.astd");
		expect(await resolveAstraviaDesignPathForSession(workspace([LANDING]), BACKGROUND)).toBe(LANDING);
	});
});

describe("打开目标设计", () => {
	/**
	 * 假工作区：文件内容、每个文件的修改次数（写入同样内容也算一次，像 mtime）与目录监听都是状态，
	 * 事后看磁盘有没有被写过、有没有挂上监听。
	 */
	function snapshotCtx() {
		const files: Record<string, string> = {
			// design.json 里还没有 hero：快照要按源码对账出来，但不能写回去。
			[`${LANDING}/design.json`]: JSON.stringify({ version: 2, type: "astravia-design", frames: [] }),
			[`${LANDING}/frames/hero.tsx`]: 'export const frame = { width: 1440, height: 900, title: "Hero" };',
		};
		const revisions: Record<string, number> = Object.fromEntries(Object.keys(files).map((path) => [path, 0]));
		const watched = new Set<string>();
		const ctx = {
			fs: {
				readFile: async (path: string) => {
					if (!(path in files)) throw new Error(`missing: ${path}`);
					return { content: files[path], encoding: "utf8" };
				},
				readDir: async (path: string) =>
					path === `${LANDING}/frames` ? [{ name: "hero.tsx", path: `${LANDING}/frames/hero.tsx`, isDirectory: false }] : [],
				writeFile: async (path: string, content: string) => {
					files[path] = content;
					revisions[path] = (revisions[path] ?? 0) + 1;
				},
				watchDirectory: (path: string) => {
					watched.add(path);
					return { dispose: () => watched.delete(path) };
				},
			},
		} as unknown as PluginContext;
		return { ctx, disk: () => ({ files: { ...files }, revisions: { ...revisions } }), watching: () => [...watched] };
	}

	it("画布开着这份设计就复用画布", async () => {
		canvasShowing(CHECKOUT);
		const target = await openDesignTarget({} as PluginContext, CHECKOUT);
		expect(target.live?.port).toBe(4321);
	});

	it("画布开着别的设计时读只读快照：画框照源码对账，不写 design.json、不监听目录", async () => {
		canvasShowing(CHECKOUT);
		const { ctx, disk, watching } = snapshotCtx();
		const before = disk();

		const target = await openDesignTarget(ctx, LANDING);

		expect(target.live).toBeNull();
		expect(target.session.manifest.frames.map((frame) => [frame.id, frame.width, frame.height])).toEqual([
			["hero", 1440, 900],
		]);
		expect(disk()).toStrictEqual(before);
		expect(watching()).toEqual([]);
	});

	it("画布记下的帧错误只对画布那份设计成立", async () => {
		canvasShowing(CHECKOUT);
		setFrameError("hero", "checkout 的 hero 坏了");
		const live = await openDesignTarget({} as PluginContext, CHECKOUT);
		const snapshot = await openDesignTarget(snapshotCtx().ctx, LANDING);
		expect(frameErrorOf(live, "hero")).toBe("checkout 的 hero 坏了");
		expect(frameErrorOf(snapshot, "hero")).toBeNull();
		setFrameError("hero", null);
	});
});
