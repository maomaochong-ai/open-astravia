import type { DesktopAction, DesktopElement } from "@astravia-org/capability-sdk";
import { describe, expect, it, vi } from "vitest";

const ipc = vi.hoisted(() => ({
	sent: [] as Array<{ channel: string; payload: unknown }>,
	listeners: new Map<string, (event: unknown, data: unknown) => void>(),
	removed: [] as Array<{ channel: string; listener: unknown }>,
}));

vi.mock("electron", () => ({
	ipcRenderer: {
		send: (channel: string, payload: unknown) => {
			ipc.sent.push({ channel, payload });
		},
		on: (channel: string, listener: (event: unknown, data: unknown) => void) => {
			ipc.listeners.set(channel, listener);
		},
		removeListener: (channel: string, listener: unknown) => {
			ipc.removed.push({ channel, listener });
		},
	},
}));

const { createDesktopControlApi } = await import("./desktop-control.js");
type IpcRendererLike = Parameters<typeof createDesktopControlApi>[0];
const renderer = (await import("electron")).ipcRenderer as unknown as IpcRendererLike;

const COLLECT_ELEMENTS = "astravia:desktop-control:collect-elements";
const COLLECT_ELEMENTS_RESULT = "astravia:desktop-control:collect-elements-result";
const EXECUTE_ACTION = "astravia:desktop-control:execute-action";
const EXECUTE_ACTION_RESULT = "astravia:desktop-control:execute-action-result";

const element: DesktopElement = { n: 0, role: "button", name: "发送", x: 10, y: 20, w: 80, h: 32 };

function reset(): void {
	ipc.sent.length = 0;
	ipc.removed.length = 0;
	ipc.listeners.clear();
}

describe("preload desktopControl API", () => {
	it("收集元素请求回传 elements，并在销毁时移除同一 listener", () => {
		reset();
		const api = createDesktopControlApi(renderer).desktopControl;
		const dispose = api.onCollectElements(() => [element]);
		const listener = ipc.listeners.get(COLLECT_ELEMENTS);
		expect(listener).toBeTypeOf("function");

		listener?.({}, { id: "req-1" });
		expect(ipc.sent).toEqual([{ channel: COLLECT_ELEMENTS_RESULT, payload: { id: "req-1", elements: [element] } }]);

		dispose();
		expect(ipc.removed).toEqual([{ channel: COLLECT_ELEMENTS, listener }]);
	});

	it("收集元素处理器抛错时回传 error 而不抛出", () => {
		reset();
		const api = createDesktopControlApi(renderer).desktopControl;
		api.onCollectElements(() => {
			throw new Error("DOM 不可用");
		});
		ipc.listeners.get(COLLECT_ELEMENTS)?.({}, { id: "req-2" });
		expect(ipc.sent).toEqual([{ channel: COLLECT_ELEMENTS_RESULT, payload: { id: "req-2", error: "DOM 不可用" } }]);

		ipc.listeners.get(COLLECT_ELEMENTS)?.({}, {});
		expect(ipc.sent).toHaveLength(1);
	});

	it("动作执行请求把 action 交给处理器并回传 id 或 error", () => {
		reset();
		const api = createDesktopControlApi(renderer).desktopControl;
		const received: DesktopAction[] = [];
		const dispose = api.onExecuteAction((action) => {
			if (action.type === "key") throw new Error("按键失败");
			received.push(action);
		});
		const listener = ipc.listeners.get(EXECUTE_ACTION);

		listener?.({}, { id: "act-1", action: { type: "click", element: 0 } });
		expect(received).toEqual([{ type: "click", element: 0 }]);
		expect(ipc.sent[0]).toEqual({ channel: EXECUTE_ACTION_RESULT, payload: { id: "act-1" } });

		listener?.({}, { id: "act-2", action: { type: "key", combo: "Enter" } });
		expect(ipc.sent[1]).toEqual({ channel: EXECUTE_ACTION_RESULT, payload: { id: "act-2", error: "按键失败" } });

		dispose();
		expect(ipc.removed).toEqual([{ channel: EXECUTE_ACTION, listener }]);
	});
});
