import { describe, expect, it, vi } from "vitest";
import { createLagProfiler } from "./main-loop-lag-profiler";

interface FakeNode {
	id: number;
	callFrame: { functionName: string; url: string; lineNumber: number };
	children?: number[];
}

function createFakeSession(profile: { nodes: FakeNode[]; samples: number[] } | Error) {
	const calls: string[] = [];
	const session = {
		connect: vi.fn(),
		disconnect: vi.fn(),
		post: vi.fn((method: string, _params: unknown, callback?: (err: Error | null, result?: unknown) => void) => {
			calls.push(method);
			if (method === "Profiler.start" || method === "Profiler.enable" || method === "Profiler.setSamplingInterval") {
				callback?.(null, {});
				return;
			}
			if (method === "Profiler.stop") {
				if (profile instanceof Error) callback?.(profile);
				else callback?.(null, { profile });
			}
		}),
	};
	return { session, calls };
}

/**
 * 采样是唯一能指名道姓的办法：几千条阻塞里九成没有标签，靠打标补不全。
 * 这两条边界决定它能不能用在真实风暴里：自耗时排序要准，失败时必须静默退场。
 */
describe("主线程 CPU 采样", () => {
	it("按自耗时排序输出热点帧，并换算成占比", async () => {
		const profile = {
			nodes: [
				{
					id: 1,
					callFrame: {
						functionName: "projectHistory",
						url: "file:///app/dist/runtime/history.js",
						lineNumber: 41,
					},
				},
				{ id: 2, callFrame: { functionName: "stringify", url: "file:///app/dist/runtime/json.js", lineNumber: 9 } },
				{ id: 3, callFrame: { functionName: "", url: "node:internal/timers", lineNumber: 0 } },
			],
			// 采样 4 次：1 号 2 次、2 号 1 次、内部帧 1 次（应被过滤）。
			samples: [1, 1, 2, 3],
		};
		const { session, calls } = createFakeSession(profile);
		const profiler = createLagProfiler({ sessionFactory: () => session, delay: async () => {} });

		const digest = await profiler.capture(2_000);

		expect(calls).toEqual(["Profiler.enable", "Profiler.setSamplingInterval", "Profiler.start", "Profiler.stop"]);
		expect(digest?.windowMs).toBe(2_000);
		expect(digest?.samples).toBe(4);
		expect(digest?.hot.map((frame) => frame.frame)).toEqual(["projectHistory history.js:42", "stringify json.js:10"]);
		expect(digest?.hot[0]?.share).toBeCloseTo(0.5);
		expect(session.disconnect).toHaveBeenCalled();
	});

	it("没有 url 的原生帧带上调用者链路，否则「38% spawn」指名不了任何人", async () => {
		// 真实形状：spawn 是原生帧（url 为空），它的开销全在主线程上，
		// 只有祖先帧能说明是谁在开进程。
		const profile = {
			nodes: [
				{ id: 1, callFrame: { functionName: "(root)", url: "", lineNumber: -1 }, children: [2] },
				{
					id: 2,
					callFrame: { functionName: "getGitStatus", url: "file:///app/dist/main.js", lineNumber: 699 },
					children: [3],
				},
				{
					id: 3,
					callFrame: { functionName: "execFile", url: "node:child_process", lineNumber: 939 },
					children: [4],
				},
				{
					id: 4,
					callFrame: { functionName: "spawn", url: "", lineNumber: -1 },
					children: [5],
				},
				{ id: 5, callFrame: { functionName: "(program)", url: "", lineNumber: -1 } },
			],
			samples: [4, 4, 4, 2],
		};
		const { session } = createFakeSession(profile);
		const profiler = createLagProfiler({ sessionFactory: () => session, delay: async () => {} });

		const digest = await profiler.capture(3_000);

		expect(digest?.hot[0]?.frame).toBe("spawn");
		// 跳出根帧与 (program)，从最近一层调用者往回写。
		expect(digest?.hot[0]?.trace).toBe("execFile node:child_process:940 ← getGitStatus main.js:700");
	});

	it("采样失败时静默返回 undefined，不影响应用", async () => {
		const { session } = createFakeSession(new Error("inspector busy"));
		const profiler = createLagProfiler({ sessionFactory: () => session, delay: async () => {} });
		await expect(profiler.capture(1_000)).resolves.toBeUndefined();
		expect(profiler.busy).toBe(false);
	});

	it("同一时间只允许一份采样", async () => {
		const profile = { nodes: [], samples: [] };
		const { session } = createFakeSession(profile);
		let release: (() => void) | undefined;
		const profiler = createLagProfiler({
			sessionFactory: () => session,
			delay: () =>
				new Promise<void>((resolve) => {
					release = resolve;
				}),
		});

		const first = profiler.capture(1_000);
		// 等第一份采样走到 delay 那一步。
		await new Promise((resolve) => setTimeout(resolve, 0));
		await expect(profiler.capture(1_000)).resolves.toBeUndefined();
		expect(release).toBeTypeOf("function");
		release?.();
		await first;
		expect(profiler.busy).toBe(false);
	});
});
