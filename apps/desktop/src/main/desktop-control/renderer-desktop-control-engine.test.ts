import type { DesktopAction, DesktopElement } from "@astravia-org/capability-sdk";
import { describe, expect, it, vi } from "vitest";

type Listener = (event: unknown, payload: unknown) => void;

const main = vi.hoisted(() => {
	const listeners = new Map<string, Set<Listener>>();
	return {
		listeners,
		ipcMain: {
			on: (channel: string, listener: Listener) => {
				const set = listeners.get(channel) ?? new Set<Listener>();
				set.add(listener);
				listeners.set(channel, set);
			},
			removeListener: (channel: string, listener: Listener) => {
				listeners.get(channel)?.delete(listener);
			},
		},
		emit(channel: string, event: unknown, payload: unknown) {
			for (const listener of listeners.get(channel) ?? []) listener(event, payload);
		},
	};
});

vi.mock("electron", () => ({ ipcMain: main.ipcMain }));

const { RendererDesktopControlEngine } = await import("./renderer-desktop-control-engine.js");

const COLLECT = "astravia:desktop-control:collect-elements";
const COLLECT_RESULT = "astravia:desktop-control:collect-elements-result";
const EXECUTE = "astravia:desktop-control:execute-action";
const EXECUTE_RESULT = "astravia:desktop-control:execute-action-result";

interface FakeOwner {
	sent: Array<{ channel: string; payload: Record<string, unknown> }>;
	webContents: {
		isDestroyed(): boolean;
		send(channel: string, payload: Record<string, unknown>): void;
		capturePage(): Promise<{ isEmpty(): boolean; toDataURL(): string }>;
	};
}

function createOwner(): FakeOwner {
	const sent: FakeOwner["sent"] = [];
	const webContents = {
		isDestroyed: () => false,
		send: (channel: string, payload: Record<string, unknown>) => {
			sent.push({ channel, payload });
		},
		capturePage: async () => ({ isEmpty: () => false, toDataURL: () => "data:image/png;base64,AAAA" }),
	};
	return { sent, webContents };
}

const noopLogger = { info: () => {}, warn: () => {}, error: () => {} };
const element: DesktopElement = { n: 0, role: "button", name: "发送", x: 10, y: 20, w: 80, h: 32 };

describe("RendererDesktopControlEngine", () => {
	it("elementSnapshot 发请求到渲染进程并等待同 id 回包", async () => {
		const owner = createOwner();
		const engine = new RendererDesktopControlEngine(owner.webContents as never, noopLogger);
		const pending = engine.elementSnapshot({ target: "own-window" });
		const request = owner.sent[0];
		expect(request?.channel).toBe(COLLECT);
		const id = request?.payload.id;
		expect(id).toBeTypeOf("string");

		main.emit(COLLECT_RESULT, { sender: owner.webContents }, { id, elements: [element] });
		await expect(pending).resolves.toEqual([element]);
		engine.dispose();
		expect(main.listeners.get(COLLECT_RESULT)?.size ?? 0).toBe(0);
	});

	it("act 把动作发给渲染进程，错误回包转成 engine_failed", async () => {
		const owner = createOwner();
		const engine = new RendererDesktopControlEngine(owner.webContents as never, noopLogger);
		const action: DesktopAction = { type: "click", element: 0 };
		const pending = engine.act({ target: "own-window", action });
		const request = owner.sent[0];
		expect(request?.channel).toBe(EXECUTE);
		expect(request?.payload.action).toEqual(action);

		main.emit(EXECUTE_RESULT, { sender: owner.webContents }, { id: request?.payload.id, error: "执行失败" });
		await expect(pending).rejects.toThrow("执行失败");
		engine.dispose();
	});

	it("忽略其他 webContents 的回包，拒绝非 own-window 目标", async () => {
		const owner = createOwner();
		const engine = new RendererDesktopControlEngine(owner.webContents as never, noopLogger);
		await expect(engine.elementSnapshot({ target: "frontmost" })).rejects.toThrow("own-window");
		await expect(engine.launchApp({ name: "Finder" })).rejects.toThrow("launch-app");

		const pending = engine.elementSnapshot({ target: "own-window" });
		const id = owner.sent[0]?.payload.id;
		main.emit(COLLECT_RESULT, { sender: {} }, { id, elements: [] });
		main.emit(COLLECT_RESULT, { sender: owner.webContents }, { id, elements: [element] });
		await expect(pending).resolves.toEqual([element]);
		engine.dispose();
	});

	it("screenSnapshot 走 capturePage，释放后挂起请求被拒绝", async () => {
		const owner = createOwner();
		const engine = new RendererDesktopControlEngine(owner.webContents as never, noopLogger);
		await expect(engine.screenSnapshot({ target: "own-window" })).resolves.toBe("data:image/png;base64,AAAA");

		const pending = engine.elementSnapshot({ target: "own-window" });
		engine.dispose();
		await expect(pending).rejects.toThrow("已释放");
	});
});
