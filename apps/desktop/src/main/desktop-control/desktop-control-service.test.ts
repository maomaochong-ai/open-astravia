import type { DesktopAction, DesktopElement, DesktopPermissionStatus } from "@astravia-org/capability-sdk";
import { describe, expect, it, vi } from "vitest";
import type { DesktopControlEngine } from "./contracts.js";
import { DesktopControlService } from "./desktop-control-service.js";

interface FakeEngineState {
	elements: DesktopElement[];
	accessibility: boolean;
	screenRecording: boolean;
	executed: string[];
}

function createFakeEngine(state: FakeEngineState): DesktopControlEngine {
	return {
		async elementSnapshot() {
			return state.elements;
		},
		async screenSnapshot() {
			return "data:image/png;base64,AAAA";
		},
		async act(input: { action: DesktopAction }) {
			state.executed.push(input.action.type);
		},
		async launchApp() {
			return { launched: true };
		},
		async closeApp() {
			return { closed: true };
		},
		async permissionStatus(): Promise<DesktopPermissionStatus> {
			return {
				supported: true,
				microphone: true,
				accessibility: state.accessibility,
				screenRecording: state.screenRecording,
			};
		},
		async permissionRequest() {
			return { granted: true };
		},
	};
}

const noopLogger = { info: () => {}, warn: () => {}, error: () => {} };
const element: DesktopElement = { n: 0, role: "button", name: "发送", x: 100, y: 200, w: 80, h: 32 };

describe("DesktopControlService", () => {
	it("forwards frontmost overlay annotations using cached window bounds and clears on empty", async () => {
		const state: FakeEngineState = {
			elements: [element],
			accessibility: false,
			screenRecording: false,
			executed: [],
		};
		const presenter = vi.fn();
		const engine: DesktopControlEngine = {
			...createFakeEngine(state),
			async frontmostWindowBounds() {
				return { x: 10, y: 20, w: 800, h: 600 };
			},
		};
		const service = new DesktopControlService(engine, noopLogger, presenter);
		await service.overlay({
			target: "frontmost",
			annotations: [{ kind: "point", point: { x: 500, y: 250 }, label: "发送", step: 1 }],
			answer: "请点击发送",
		});
		expect(presenter).toHaveBeenLastCalledWith({
			bounds: { x: 10, y: 20, w: 800, h: 600 },
			annotations: [{ kind: "point", point: { x: 500, y: 250 }, label: "发送", step: 1 }],
			answer: "请点击发送",
		});
		await service.overlay({ target: "frontmost", annotations: [] });
		expect(presenter).toHaveBeenLastCalledWith({ bounds: null, annotations: [] });
		await expect(service.overlay({ target: "own-window", annotations: [] })).rejects.toMatchObject({
			code: "invalid_request",
		});
	});

	it("forwards closeApp and passes the target window handle to the guide overlay", async () => {
		const state: FakeEngineState = {
			elements: [element],
			accessibility: true,
			screenRecording: true,
			executed: [],
		};
		const presenter = vi.fn();
		const closeApp = vi.fn(async () => ({ closed: true }));
		const engine: DesktopControlEngine = {
			...createFakeEngine(state),
			closeApp,
			async frontmostWindowBounds() {
				return { x: 10, y: 20, w: 800, h: 600 };
			},
			frontmostWindowOwnerHwnd() {
				return "777";
			},
		};
		const service = new DesktopControlService(engine, noopLogger, presenter);
		await expect(service.closeApp({ name: "Notepad" })).resolves.toEqual({ closed: true });
		expect(closeApp).toHaveBeenCalledWith({ name: "Notepad" }, undefined);
		await service.overlay({
			target: "frontmost",
			annotations: [{ kind: "point", point: { x: 500, y: 250 }, label: "发送", step: 1 }],
		});
		expect(presenter).toHaveBeenLastCalledWith({
			bounds: { x: 10, y: 20, w: 800, h: 600 },
			annotations: [{ kind: "point", point: { x: 500, y: 250 }, label: "发送", step: 1 }],
			ownerHwnd: "777",
		});
	});

	it("element snapshot 递增 revision 并返回元素", async () => {
		const state: FakeEngineState = {
			elements: [element],
			accessibility: false,
			screenRecording: false,
			executed: [],
		};
		const service = new DesktopControlService(createFakeEngine(state), noopLogger);

		const first = await service.elementSnapshot({ target: "own-window" });
		const second = await service.elementSnapshot({ target: "own-window" });

		expect(first.revision).toBe(1);
		expect(second.revision).toBe(2);
		expect(first.elements).toEqual([element]);
	});

	it("own-window 动作免权限且递增 revision", async () => {
		const state: FakeEngineState = { elements: [], accessibility: false, screenRecording: false, executed: [] };
		const service = new DesktopControlService(createFakeEngine(state), noopLogger);

		await service.elementSnapshot({ target: "own-window" });
		const result = await service.act({ target: "own-window", action: { type: "click", element: 0 } });

		expect(result.revision).toBe(2);
		expect(state.executed).toEqual(["click"]);
	});

	it("过期 snapshotRevision 拒绝动作", async () => {
		const state: FakeEngineState = { elements: [], accessibility: false, screenRecording: false, executed: [] };
		const service = new DesktopControlService(createFakeEngine(state), noopLogger);

		await service.elementSnapshot({ target: "own-window" });
		await service.elementSnapshot({ target: "own-window" }); // revision = 2

		await expect(
			service.act({ target: "own-window", snapshotRevision: 1, action: { type: "click", element: 0 } }),
		).rejects.toMatchObject({ code: "stale_snapshot" });
		expect(state.executed).toEqual([]);
	});

	it("frontmost 动作需辅助功能权限", async () => {
		const state: FakeEngineState = { elements: [], accessibility: false, screenRecording: false, executed: [] };
		const service = new DesktopControlService(createFakeEngine(state), noopLogger);

		await expect(
			service.act({ target: "frontmost", action: { type: "click", point: { x: 500, y: 500 } } }),
		).rejects.toMatchObject({ code: "permission_denied" });
		expect(state.executed).toEqual([]);
	});

	it("frontmost 元素快照需辅助功能权限，不要求屏幕录制", async () => {
		const denied: FakeEngineState = { elements: [], accessibility: false, screenRecording: true, executed: [] };
		const deniedService = new DesktopControlService(createFakeEngine(denied), noopLogger);
		await expect(deniedService.elementSnapshot({ target: "frontmost" })).rejects.toMatchObject({
			code: "permission_denied",
		});

		const granted: FakeEngineState = {
			elements: [element],
			accessibility: true,
			screenRecording: false,
			executed: [],
		};
		const grantedService = new DesktopControlService(createFakeEngine(granted), noopLogger);
		await expect(grantedService.elementSnapshot({ target: "frontmost" })).resolves.toMatchObject({
			elements: [element],
		});
	});

	it("frontmost 看屏需屏幕录制权限", async () => {
		const state: FakeEngineState = { elements: [], accessibility: true, screenRecording: false, executed: [] };
		const service = new DesktopControlService(createFakeEngine(state), noopLogger);

		await expect(service.screenSnapshot({ target: "frontmost" })).rejects.toMatchObject({
			code: "permission_denied",
		});
	});

	it("权限就绪后 frontmost 动作执行成功", async () => {
		const state: FakeEngineState = { elements: [], accessibility: true, screenRecording: true, executed: [] };
		const service = new DesktopControlService(createFakeEngine(state), noopLogger);

		const result = await service.act({ target: "frontmost", action: { type: "click", point: { x: 500, y: 500 } } });

		expect(state.executed).toEqual(["click"]);
		expect(result.revision).toBe(1);
	});

	it("引擎失败包装为 engine_failed", async () => {
		const engine: DesktopControlEngine = {
			...createFakeEngine({ elements: [], accessibility: false, screenRecording: false, executed: [] }),
			async elementSnapshot() {
				throw new Error("boom");
			},
		};
		const service = new DesktopControlService(engine, noopLogger);

		await expect(service.elementSnapshot({ target: "own-window" })).rejects.toMatchObject({ code: "engine_failed" });
	});
});
