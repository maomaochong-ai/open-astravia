// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { subscribeDirChanged } from "./dir-change-events";

let handlers: Array<(dirPath: string) => void> = [];
let onDirChanged: ReturnType<typeof vi.fn>;

beforeEach(() => {
	handlers = [];
	onDirChanged = vi.fn((handler: (dirPath: string) => void) => {
		handlers.push(handler);
		return () => {
			const index = handlers.indexOf(handler);
			if (index >= 0) handlers.splice(index, 1);
		};
	});
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: { fs: { onDirChanged } },
	});
});

afterEach(() => {
	delete (window as unknown as { astravia?: unknown }).astravia;
});

describe("subscribeDirChanged", () => {
	it("shares one IPC listener across subscribers and releases it when the last leaves", () => {
		const first = vi.fn();
		const second = vi.fn();
		const offFirst = subscribeDirChanged(first);
		const offSecond = subscribeDirChanged(second);
		expect(onDirChanged).toHaveBeenCalledTimes(1);

		handlers[0]?.("/ws/src");
		expect(first).toHaveBeenCalledWith("/ws/src");
		expect(second).toHaveBeenCalledWith("/ws/src");

		offFirst();
		expect(handlers).toHaveLength(1);
		offSecond();
		expect(handlers).toHaveLength(0);
	});

	it("re-subscribing after everyone left installs a fresh listener", () => {
		const off = subscribeDirChanged(vi.fn());
		off();
		expect(handlers).toHaveLength(0);

		const listener = vi.fn();
		const offAgain = subscribeDirChanged(listener);
		expect(onDirChanged).toHaveBeenCalledTimes(2);
		handlers[0]?.("/ws");
		expect(listener).toHaveBeenCalledWith("/ws");
		offAgain();
	});

	it("one throwing listener does not block the others", () => {
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		const healthy = vi.fn();
		const offBad = subscribeDirChanged(() => {
			throw new Error("boom");
		});
		const offGood = subscribeDirChanged(healthy);
		handlers[0]?.("/ws");
		expect(healthy).toHaveBeenCalledWith("/ws");
		expect(error).toHaveBeenCalled();
		offBad();
		offGood();
		error.mockRestore();
	});
});
