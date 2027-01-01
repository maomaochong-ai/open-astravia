import { describe, expect, it, vi } from "vitest";
import { CompositeDesktopControlEngine } from "./composite-desktop-control-engine.js";
import type { DesktopControlEngine } from "./contracts.js";

function fakeEngine(overrides: Partial<DesktopControlEngine> = {}): DesktopControlEngine {
	return {
		elementSnapshot: vi.fn(async () => []),
		screenSnapshot: vi.fn(async () => "data:image/png;base64,AAAA"),
		act: vi.fn(async () => undefined),
		launchApp: vi.fn(async () => ({ launched: false })),
		closeApp: vi.fn(async () => ({ closed: false })),
		permissionStatus: vi.fn(async () => ({
			supported: true,
			microphone: true,
			accessibility: true,
			screenRecording: true,
		})),
		permissionRequest: vi.fn(async () => ({ granted: true })),
		...overrides,
	};
}

describe("CompositeDesktopControlEngine", () => {
	it("falls back to the own-window engine when the foreground is Astravia itself", async () => {
		const selfCapture = () => {
			throw new Error("self-capture: foreground window belongs to the excluded process");
		};
		const renderer = fakeEngine({
			elementSnapshot: vi.fn(async () => [{ n: 0, role: "button", name: "发送", x: 0, y: 0, w: 10, h: 10 }]),
		});
		const native = fakeEngine({
			elementSnapshot: vi.fn(selfCapture),
			screenSnapshot: vi.fn(selfCapture),
			act: vi.fn(selfCapture),
		});
		const engine = new CompositeDesktopControlEngine(renderer, native);

		await expect(engine.elementSnapshot({ target: "frontmost" })).resolves.toEqual([
			{ n: 0, role: "button", name: "发送", x: 0, y: 0, w: 10, h: 10 },
		]);
		await expect(engine.screenSnapshot({ target: "frontmost" })).resolves.toBe("data:image/png;base64,AAAA");
		await engine.act({ target: "frontmost", action: { type: "click", element: 0 } });

		expect(renderer.elementSnapshot).toHaveBeenCalledWith({ target: "own-window" }, undefined);
		expect(renderer.screenSnapshot).toHaveBeenCalledWith({ target: "own-window" }, undefined);
		expect(renderer.act).toHaveBeenCalledWith(
			{ target: "own-window", action: { type: "click", element: 0 } },
			undefined,
		);
	});

	it("keeps non-self-capture frontmost failures", async () => {
		const native = fakeEngine({
			elementSnapshot: vi.fn(async () => {
				throw new Error("no foreground window");
			}),
		});
		const renderer = fakeEngine();
		const engine = new CompositeDesktopControlEngine(renderer, native);
		await expect(engine.elementSnapshot({ target: "frontmost" })).rejects.toThrow("no foreground window");
		expect(renderer.elementSnapshot).not.toHaveBeenCalled();
	});
});
