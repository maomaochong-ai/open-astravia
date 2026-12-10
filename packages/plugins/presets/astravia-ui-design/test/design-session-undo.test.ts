/**
 * 画布上的用户操作能撤销 / 重做，而且只回滚用户自己的改动。
 *
 * 两条不变式：
 * 1. 一次「套用预设尺寸」（收起展开 + 改尺寸 + 改圆角）在撤销栈里是一条，不是三条；
 * 2. agent 在中间改过这个画框时，撤销放弃那一步并报冲突，而不是静默覆盖它的改动。
 */
import { expect, it, vi } from "vitest";
import type { PluginContext } from "@astravia-org/plugin-sdk";
import { DesignSession } from "../src/astravia-design/design-session";

const DIR = "/w/demo.astravia-design";
const MANIFEST = `${DIR}/design.json`;

const frameSource = (title: string) =>
	`export const frame = { width: 390, height: 844, title: "${title}" };\nexport default function F() { return null; }\n`;

function fakeCtx() {
	const files: Record<string, string> = {
		[MANIFEST]: JSON.stringify({
			type: "astravia-design",
			canvas: { x: 0, y: 0, zoom: 1 },
			frames: [
				{
					id: "home",
					file: "frames/home.tsx",
					title: "首页",
					x: 0,
					y: 0,
					width: 390,
					height: 844,
					meta: { width: 390, height: 844, title: "首页" },
				},
			],
		}),
		[`${DIR}/frames/home.tsx`]: frameSource("首页"),
	};
	const fs = {
		readFile: vi.fn(async (path: string) => {
			const content = files[path];
			if (content === undefined) throw new Error(`ENOENT: ${path}`);
			return { content };
		}),
		writeFile: vi.fn(async (path: string, content: string) => {
			files[path] = content;
		}),
		delete: vi.fn(async (path: string) => {
			delete files[path];
		}),
		// 恢复被删掉的 frame 前要先确认路径空着（见 DesignSession.restoreFrameFile）。
		stat: vi.fn(async (path: string) =>
			path in files ? { size: 0, modifiedAt: 0, createdAt: 0 } : null,
		),
		// 目录列表跟着文件表走：新建 / 删除 frame 之后 reconcile 才能看见变化。
		readDir: vi.fn(async (dir: string) => {
			const prefix = `${dir}/`;
			return Object.keys(files)
				.filter((path) => path.startsWith(prefix) && !path.slice(prefix.length).includes("/"))
				.map((path) => ({ name: path.slice(prefix.length), path, isDirectory: false }));
		}),
		watchDirectory: vi.fn(() => ({ dispose: vi.fn() })),
	};
	return { ctx: { fs } as unknown as PluginContext, files };
}

async function openSession() {
	const { ctx, files } = fakeCtx();
	const session = new DesignSession(ctx, DIR);
	await session.loadSnapshot();
	return { session, files };
}

it("拖一次 → 撤销回到原位 → 重做再走回去", async () => {
	const { session } = await openSession();
	session.updateFramePlacement("home", { x: 120, y: 60 }, "move");
	expect(session.undoHistory.canUndo).toBe(true);

	const undone = await session.undo();
	expect(undone.status).toBe("done");
	expect(session.manifest.frames[0]).toMatchObject({ x: 0, y: 0 });

	const redone = await session.redo();
	expect(redone.status).toBe("done");
	expect(session.manifest.frames[0]).toMatchObject({ x: 120, y: 60 });
	session.dispose();
});

it("套用预设尺寸是撤销栈里的一条，不是三条", async () => {
	const { session } = await openSession();
	// 展开自己也是一次可撤销的操作：先撤销掉它，再从干净状态演示合成的那一步。
	session.setFrameExpanded("home", true);
	expect((await session.undo()).status).toBe("done");
	expect(session.manifest.frames[0]?.expanded).toBeUndefined();

	session.transact("size", () => {
		session.setFrameExpanded("home", true);
		session.updateFramePlacement("home", { width: 393, height: 852, radius: 55 }, "size");
	});
	// 一步撤销把三件事一起回滚。
	await session.undo();
	const frame = session.manifest.frames[0];
	expect(frame).toMatchObject({ width: 390, height: 844 });
	expect(frame?.expanded).toBeUndefined();
	expect(frame?.radius).toBeUndefined();
	expect(session.undoHistory.canUndo).toBe(false);
	session.dispose();
});

it("agent 在中间改过这个画框：撤销放弃那一步并报冲突，不覆盖它的改动", async () => {
	const { session } = await openSession();
	session.updateFramePlacement("home", { x: 120 }, "move");

	// 模拟 agent 改了同一帧：直接改 manifest，不经过用户操作（因此不入栈）。
	session.manifest = {
		...session.manifest,
		frames: session.manifest.frames.map((frame) =>
			frame.id === "home" ? { ...frame, x: 300, width: 400 } : frame,
		),
	};

	const outcome = await session.undo();
	expect(outcome.status).toBe("conflict");
	// 冲突那一条被丢掉：agent 的改动保持原样，没有被静默回滚。
	expect(session.manifest.frames[0]).toMatchObject({ x: 300, width: 400 });
	expect(session.undoHistory.canUndo).toBe(false);
	session.dispose();
});

it("新建的画框能撤销（连源码一起收回去）", async () => {
	const { session, files } = await openSession();
	const id = await session.createFrame("详情", 390, 844, 470, 0);
	expect(files[`${DIR}/frames/${id}.tsx`]).toBeTruthy();
	expect(session.manifest.frames.some((frame) => frame.id === id)).toBe(true);

	const outcome = await session.undo();
	expect(outcome.status).toBe("done");
	expect(files[`${DIR}/frames/${id}.tsx`]).toBeUndefined();
	expect(session.manifest.frames.some((frame) => frame.id === id)).toBe(false);

	// 重做把文件写回去。
	expect((await session.redo()).status).toBe("done");
	expect(files[`${DIR}/frames/${id}.tsx`]).toBeTruthy();
	expect(session.manifest.frames.some((frame) => frame.id === id)).toBe(true);
	session.dispose();
});

it("删掉的画框能撤销：源码按原 id、原位置写回", async () => {
	const { session, files } = await openSession();
	const id = await session.createFrame("详情", 390, 844, 470, 0);
	await session.deleteFrame(id);
	expect(session.manifest.frames.some((frame) => frame.id === id)).toBe(false);
	expect(files[`${DIR}/frames/${id}.tsx`]).toBeUndefined();

	// 撤掉删除：文件与条目都回来，位置还是原来的。
	expect((await session.undo()).status).toBe("done");
	expect(files[`${DIR}/frames/${id}.tsx`]).toBeTruthy();
	expect(session.manifest.frames.find((frame) => frame.id === id)?.x).toBe(470);
	session.dispose();
});
