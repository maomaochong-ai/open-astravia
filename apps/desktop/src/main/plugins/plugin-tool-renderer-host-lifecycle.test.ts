import { describe, expect, it, vi } from "vitest";
import {
	PLUGIN_TOOL_RENDERER_LOADING_MESSAGE,
	PluginToolRendererHostLifecycle,
} from "./plugin-tool-renderer-host-lifecycle.js";

describe("PluginToolRendererHostLifecycle", () => {
	it("invalidates in-flight delivery and rejects new tools while the renderer document reloads", () => {
		const lifecycle = new PluginToolRendererHostLifecycle();
		const failInFlight = vi.fn();

		expect(lifecycle.acquire(failInFlight)).toMatchObject({
			ok: false,
			error: { message: PLUGIN_TOOL_RENDERER_LOADING_MESSAGE },
		});

		lifecycle.markReady();
		const lease = lifecycle.acquire(failInFlight);
		expect(lease.ok).toBe(true);

		lifecycle.markLoading();
		expect(failInFlight).toHaveBeenCalledOnce();
		expect(failInFlight).toHaveBeenCalledWith(
			expect.objectContaining({ message: PLUGIN_TOOL_RENDERER_LOADING_MESSAGE }),
		);
		expect(lifecycle.acquire(vi.fn())).toMatchObject({
			ok: false,
			error: { message: PLUGIN_TOOL_RENDERER_LOADING_MESSAGE },
		});

		lifecycle.markReady();
		expect(lifecycle.acquire(vi.fn())).toMatchObject({ ok: true });
	});

	it("cannot become ready again after disposal", () => {
		const lifecycle = new PluginToolRendererHostLifecycle();
		lifecycle.markReady();
		lifecycle.dispose();
		lifecycle.markReady();

		expect(lifecycle.acquire(vi.fn())).toMatchObject({
			ok: false,
			error: { message: "Plugin host renderer was disposed" },
		});
	});

	// 插件工具跑在主窗口渲染进程里，窗口在后台时会被节流；宿主据此只在工具干活期间关掉节流。
	describe("工具调用进行中的信号", () => {
		function readyLifecycle() {
			const changes: boolean[] = [];
			const lifecycle = new PluginToolRendererHostLifecycle({ onBusyChange: (busy) => changes.push(busy) });
			lifecycle.markReady();
			return { lifecycle, changes };
		}

		it("第一个调用开始时通知一次，最后一个结束时再通知一次", () => {
			const { lifecycle, changes } = readyLifecycle();
			const first = lifecycle.acquire(vi.fn());
			const second = lifecycle.acquire(vi.fn());
			expect(changes).toEqual([true]);

			if (first.ok) first.release();
			expect(changes).toEqual([true]);
			if (second.ok) second.release();
			expect(changes).toEqual([true, false]);
		});

		it("重复释放不会多扣，同一个回调登记两次按两次调用算", () => {
			const { lifecycle, changes } = readyLifecycle();
			const shared = vi.fn();
			const first = lifecycle.acquire(shared);
			const second = lifecycle.acquire(shared);
			if (first.ok) {
				first.release();
				first.release();
			}
			expect(changes).toEqual([true]);
			if (second.ok) second.release();
			expect(changes).toEqual([true, false]);
		});

		it("页面重载作废进行中的调用时先恢复节流", () => {
			const { lifecycle, changes } = readyLifecycle();
			const lease = lifecycle.acquire(vi.fn());
			expect(changes).toEqual([true]);

			lifecycle.markLoading();
			expect(changes).toEqual([true, false]);
			// 作废后释放不得再发一次通知。
			if (lease.ok) lease.release();
			expect(changes).toEqual([true, false]);
		});

		it("渲染进程未就绪时拿不到租约，也不该切节流", () => {
			const changes: boolean[] = [];
			const lifecycle = new PluginToolRendererHostLifecycle({ onBusyChange: (busy) => changes.push(busy) });
			expect(lifecycle.acquire(vi.fn())).toMatchObject({ ok: false });
			expect(changes).toEqual([]);
		});
	});
});
