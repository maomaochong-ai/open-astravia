// @vitest-environment jsdom

import { act, render } from "@testing-library/react";
import { Provider } from "jotai";
import { createStore } from "jotai/vanilla";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { activeSessionAtom, type ActiveSession, expandedDirsAtom, fileTreeCacheAtom } from "@shared/store/atoms";
import { useFileTree } from "./useFileTree";

/**
 * 主进程广播的是 `path.resolve` 之后的路径，渲染层的根目录是项目里存的原始写法。
 * 两边字符串直接比会让 `dir-changed` 全部落空 —— 用户看到的就是
 * 「工作区明明打开了，别人改的文件在目录树里一直不出现」。
 */
interface FsStub {
	readDir: ReturnType<typeof vi.fn>;
	watchDir: ReturnType<typeof vi.fn>;
	unwatchDir: ReturnType<typeof vi.fn>;
	emitDirChanged: (dirPath: string) => void;
}

function installFsStub(): FsStub {
	const handlers = new Set<(dirPath: string) => void>();
	const readDir = vi.fn(async (dirPath: string) => [
		{ name: "src", path: `${dirPath}/src`, isDirectory: true, size: 0, modifiedAt: 0 },
	]);
	const watchDir = vi.fn(async () => {});
	const unwatchDir = vi.fn(async () => {});
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			fs: {
				readDir,
				watchDir,
				unwatchDir,
				onDirChanged: (handler: (dirPath: string) => void) => {
					handlers.add(handler);
					return () => {
						handlers.delete(handler);
					};
				},
			},
		},
	});
	return {
		readDir,
		watchDir,
		unwatchDir,
		emitDirChanged: (dirPath) => {
			for (const handler of handlers) handler(dirPath);
		},
	};
}

function mountTree(cwd: string): {
	store: ReturnType<typeof createStore>;
	rerenderWith: (next: string) => void;
	unmount: () => void;
} {
	const store = createStore();
	function Harness({ path }: { path: string }): ReactNode {
		useFileTree(path);
		return null;
	}
	const view = render(
		<Provider store={store}>
			<Harness path={cwd} />
		</Provider>,
	);
	return {
		store,
		unmount: () => {
			view.unmount();
		},
		rerenderWith: (next: string) => {
			view.rerender(
				<Provider store={store}>
					<Harness path={next} />
				</Provider>,
			);
		},
	};
}

let fs: FsStub;

beforeEach(() => {
	vi.useFakeTimers();
	fs = installFsStub();
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe("useFileTree 目录监听", () => {
	it("分隔符与大小写不同的变更事件仍然刷新对应目录", async () => {
		// 项目路径用正斜杠、盘符大写；主进程 resolve 之后回来的是反斜杠、小写盘符。
		mountTree("C:/Work/App");
		await act(async () => {
			await Promise.resolve();
		});
		expect(fs.readDir).toHaveBeenCalledWith("C:/Work/App");

		await act(async () => {
			fs.emitDirChanged("c:\\work\\app");
			vi.advanceTimersByTime(200);
			await Promise.resolve();
		});

		// 重新读的必须是渲染层自己那份路径，否则缓存里会留下一份只在写法上不同的键。
		expect(fs.readDir).toHaveBeenCalledTimes(2);
		expect(fs.readDir).toHaveBeenLastCalledWith("C:/Work/App");
	});

	it("目录监听读回相同内容时保持缓存引用，避免整棵树重渲染闪烁", async () => {
		const { store } = mountTree("/repo/stable");
		await act(async () => {
			await Promise.resolve();
		});
		const first = store.get(fileTreeCacheAtom);
		await act(async () => {
			fs.emitDirChanged("/repo/stable");
			vi.advanceTimersByTime(200);
			await Promise.resolve();
		});
		expect(fs.readDir).toHaveBeenCalledTimes(2);
		expect(store.get(fileTreeCacheAtom)).toBe(first);
	});

	it("切换工作区只放掉旧目录的监听，不重建当前目录的 watcher", async () => {
		const { rerenderWith } = mountTree("/repo/one");
		await act(async () => {
			await Promise.resolve();
		});
		expect(fs.watchDir).toHaveBeenCalledTimes(1);

		await act(async () => {
			rerenderWith("/repo/two");
			await Promise.resolve();
		});

		expect(fs.unwatchDir).toHaveBeenCalledWith("/repo/one");
		expect(fs.unwatchDir).not.toHaveBeenCalledWith("/repo/two");
		expect(fs.watchDir).toHaveBeenLastCalledWith("/repo/two");
	});

	it("卸载时放掉的是当前目录的监听，而不是挂载那一刻的列表", async () => {
		const { rerenderWith, unmount } = mountTree("/repo/one");
		await act(async () => {
			await Promise.resolve();
		});
		await act(async () => {
			rerenderWith("/repo/two");
			await Promise.resolve();
		});

		act(() => {
			unmount();
		});

		// 登记者是个 Map 且每次换目录都会整体替换：清理时若用挂载那一刻的快照，
		// 这里一次 unwatch 都不会发，主进程那边就留着永远不再有人关的 watcher。
		expect(fs.unwatchDir).toHaveBeenCalledWith("/repo/two");
	});
	/*
	 * 会话对象在流式期间每条消息都会换实例（流式事件、历史同步都写 activeSessionAtom）。
	 * 文件树若直接订阅整个对象，每来一条消息就重算一次可见列表，用户看到的就是整树闪动。
	 * 这里断言：cwd 没变时，换实例不得重新读目录，也不得重建 watcher。
	 */
	it("会话对象换实例但 cwd 没变时不重读目录、不重建 watcher", async () => {
		const { store } = mountTree("/repo/one");
		await act(async () => {
			await Promise.resolve();
		});
		const readsAfterMount = fs.readDir.mock.calls.length;
		const watchesAfterMount = fs.watchDir.mock.calls.length;

		await act(async () => {
			for (let turn = 0; turn < 5; turn++) {
				store.set(activeSessionAtom, {
					runtimeId: "runtime-1",
					cwd: "/repo/one",
					sessionPath: "/repo/one/sessions/a.jsonl",
					lastMessageAt: turn,
				} as unknown as ActiveSession);
				await Promise.resolve();
			}
		});

		expect(fs.readDir.mock.calls.length).toBe(readsAfterMount);
		expect(fs.watchDir.mock.calls.length).toBe(watchesAfterMount);
	});

	/*
	 * 打开已有会话时，打开器会先把 activeSession 置 null（等运行时回填），紧接着再填回同一个 cwd。
	 * 若把中间那一瞬当成「换成空目录」，文件树就会清空缓存、折叠所有目录、重新读盘。
	 * 用户看到的就是进入会话后文件树闪一下。
	 *
	 * 必须走 activeSessionAtom 这条路径（不传 cwdOverride），否则测不到根目录的推导。
	 */
	it("进入会话时 activeSession 短暂为 null，不重读目录", async () => {
		const store = createStore();
		function Harness(): ReactNode {
			useFileTree();
			return null;
		}
		render(
			<Provider store={store}>
				<Harness />
			</Provider>,
		);

		const session = (lastMessageAt: number) =>
			({
				runtimeId: "runtime-1",
				cwd: "/repo/one",
				sessionPath: "/repo/one/sessions/a.jsonl",
				lastMessageAt,
			}) as unknown as ActiveSession;

		await act(async () => {
			store.set(activeSessionAtom, session(1));
			await Promise.resolve();
		});
		const readsAfterOpen = fs.readDir.mock.calls.length;
		expect(readsAfterOpen).toBeGreaterThan(0);

		// 打开器在切会话时先清空 activeSession，运行时回填后才重新有值。
		await act(async () => {
			store.set(activeSessionAtom, null);
			await Promise.resolve();
		});
		await act(async () => {
			store.set(activeSessionAtom, session(2));
			await Promise.resolve();
		});

		// 空值那一下不能把缓存洗掉，回填同一目录时也不应再读一次盘。
		expect(fs.readDir.mock.calls.length).toBe(readsAfterOpen);
	});

	/*
	 * 从一个项目的会话切到另一个项目的会话：打开器同样会先置 null 再回填。
	 * 上一份实现用 lastRootRef 把空值挡成「还是旧项目」，于是先按旧项目读一次、
	 * 回填新项目后再清缓存重读——用户看到的是旧树消失、新树长出，即「切项目时闪一下」。
	 * 期望：整个切换过程中只按新项目读盘一次，不先读旧项目。
	 */
	it("第二个文件面板挂载时复用同一份已加载的共享树，不再读盘也不清空缓存", async () => {
		const store = createStore();
		function Harness(): ReactNode {
			useFileTree("/repo/one");
			return null;
		}
		const view = render(
			<Provider store={store}>
				<Harness />
			</Provider>,
		);
		await act(async () => {
			await Promise.resolve();
		});
		const readsAfterFirst = fs.readDir.mock.calls.length;
		const cachedBefore = store.get(fileTreeCacheAtom);

		view.rerender(
			<Provider store={store}>
				<Harness />
				<Harness />
			</Provider>,
		);
		await act(async () => {
			await Promise.resolve();
		});

		expect(fs.readDir.mock.calls.length).toBe(readsAfterFirst);
		expect(store.get(fileTreeCacheAtom).has("/repo/one")).toBe(true);
		expect(store.get(fileTreeCacheAtom).get("/repo/one")).toBe(cachedBefore.get("/repo/one"));
	});

	it("多棵文件树共享同一目录监听：卸载一棵不关闭其他树仍在用的 watcher", async () => {
		const store = createStore();
		function Harness(): ReactNode {
			useFileTree("/repo/shared");
			return null;
		}
		const mountOne = () =>
			render(
				<Provider store={store}>
					<Harness />
				</Provider>,
			);
		const first = mountOne();
		const second = mountOne();
		await act(async () => {
			await Promise.resolve();
		});
		expect(fs.watchDir).toHaveBeenCalledTimes(1);

		first.unmount();
		await act(async () => {
			await Promise.resolve();
		});
		expect(fs.unwatchDir).not.toHaveBeenCalled();

		second.unmount();
		await act(async () => {
			await Promise.resolve();
		});
		expect(fs.unwatchDir).toHaveBeenCalledTimes(1);
		expect(fs.unwatchDir).toHaveBeenCalledWith("/repo/shared");
	});

	it("跨项目切会话时不先读旧项目再读新项目", async () => {
		const store = createStore();
		function Harness(): ReactNode {
			useFileTree();
			return null;
		}
		render(
			<Provider store={store}>
				<Harness />
			</Provider>,
		);

		const session = (cwd: string, lastMessageAt: number) =>
			({
				runtimeId: "runtime-1",
				cwd,
				sessionPath: `${cwd}/sessions/a.jsonl`,
				lastMessageAt,
			}) as unknown as ActiveSession;

		// 先打开项目 A 的会话。
		await act(async () => {
			store.set(activeSessionAtom, session("/repo/a", 1));
			await Promise.resolve();
		});
		expect(fs.readDir).toHaveBeenCalledWith("/repo/a");

		const readsBeforeSwitch = fs.readDir.mock.calls.length;

		// 切到项目 B：先置 null，再回填 B。
		await act(async () => {
			store.set(activeSessionAtom, null);
			await Promise.resolve();
		});
		await act(async () => {
			store.set(activeSessionAtom, session("/repo/b", 2));
			await Promise.resolve();
		});

		// 空值那一下不能按旧项目 A 再读一次。
		const readsDuringSwitch = fs.readDir.mock.calls.slice(readsBeforeSwitch).map((call) => call[0]);
		expect(readsDuringSwitch).not.toContain("/repo/a");
		// 新项目 B 必须读到。
		expect(readsDuringSwitch).toContain("/repo/b");
	});
});

describe("useFileTree 展开状态", () => {
	it("切走工作区再切回时，恢复该工作区展开的目录并重新读取子层内容", async () => {
		const store = createStore();
		function Harness({ path }: { path: string }): ReactNode {
			useFileTree(path);
			return null;
		}
		const view = render(
			<Provider store={store}>
				<Harness path="/repo/restore-one" />
			</Provider>,
		);
		await act(async () => {
			await Promise.resolve();
		});

		// 模拟用户在文件树里展开了一层子目录。
		await act(async () => {
			store.set(expandedDirsAtom, new Set(["/repo/restore-one/src"]));
			await Promise.resolve();
		});
		expect(store.get(expandedDirsAtom).has("/repo/restore-one/src")).toBe(true);

		// 切到另一个工作区：当前展开集合换成新工作区的（空）。
		view.rerender(
			<Provider store={store}>
				<Harness path="/repo/restore-two" />
			</Provider>,
		);
		await act(async () => {
			await Promise.resolve();
		});
		expect(store.get(expandedDirsAtom).has("/repo/restore-one/src")).toBe(false);

		fs.readDir.mockClear();
		// 切回原工作区：展开集合与子层目录内容都应恢复。
		view.rerender(
			<Provider store={store}>
				<Harness path="/repo/restore-one" />
			</Provider>,
		);
		await act(async () => {
			await Promise.resolve();
		});

		expect(store.get(expandedDirsAtom).has("/repo/restore-one/src")).toBe(true);
		expect(fs.readDir).toHaveBeenCalledWith("/repo/restore-one/src");
		expect(store.get(fileTreeCacheAtom).has("/repo/restore-one/src")).toBe(true);
	});
});
