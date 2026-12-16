// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useGitTabMeta } from "../src/components/useGitTabMeta";
import { invalidateGitTabProbe, publishGitTabProbe, setFsApi, setGitCommand } from "../src/git/runtime";

/** 探测会回落到 fs.stat 判断目录里有没有 `.git`，这里只需要一个「都不存在」的实现。 */
const fsStub = { stat: async () => null };


/**
 * 宿主把 `useMeta` 的 `null` 读成「这张卡不存在」：`resolveActivityTabs` 直接把它从候选里
 * 去掉，于是 `openActivityTab` 挂了显式上栏记录也打不开——用户点「本轮改动卡 → 审阅」时
 * 面板停在原来那页、标签卡也不上栏。
 *
 * 所以只要 cwd 存在，这个 hook 就必须给出结论；探测还没回来时给 `{ pinned: false }`
 * （进「+」可添加池，不抢标签栏）。
 */
describe("useGitTabMeta", () => {
	afterEach(() => {
		cleanup();
		invalidateGitTabProbe();
	});

	it("没有 cwd 时不进入候选", () => {
		const { result } = renderHook(() => useGitTabMeta({ cwd: "" }));
		expect(result.current).toBeNull();
	});

	it("探测还没回来时仍给出候选，且不固定标签栏", () => {
		// 命令永不返回：模拟探测进行中。
		setGitCommand({ appIcon: async () => null, spawn: async () => ({}) as never, run: () => new Promise(() => {}) });
		setFsApi(fsStub as never);

		const { result } = renderHook(() => useGitTabMeta({ cwd: "C:\\work\\app" }));

		expect(result.current).toEqual({ pinned: false });
	});

	it("确认是仓库后固定，非仓库目录留在可添加池", () => {
		setGitCommand({ appIcon: async () => null, spawn: async () => ({}) as never, run: async () => ({ exitCode: 1, stdout: "", stderr: "" }) });
		setFsApi(fsStub as never);
		publishGitTabProbe("C:\\work\\repo", "repo");
		publishGitTabProbe("C:\\work\\plain", "not-repo");

		const repo = renderHook(() => useGitTabMeta({ cwd: "C:/work/repo" }));
		const plain = renderHook(() => useGitTabMeta({ cwd: "C:/work/plain" }));

		expect(repo.result.current).toEqual({ pinned: true });
		expect(plain.result.current).toEqual({ pinned: false });
	});
});
