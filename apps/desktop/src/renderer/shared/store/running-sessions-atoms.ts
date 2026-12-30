import { atom } from "jotai";

/**
 * 自身回合正在 streaming 的 session 集合（key 为 sessionPath）。
 * 由 main 进程通过 astravia:session:running-changed 事件 + 启动时 list-running snapshot 维护。
 * 输入栏、停止按钮与 isStreamingAtom 只认这份「会话自己的回合」；
 * 列表里的运行标记请改用 {@link busySessionPathsAtom}。
 */
export const runningSessionPathsAtom = atom<Set<string>>(new Set<string>());

/**
 * 仍有工蜂在干活的蜂巢对应的蜂后会话路径集合。
 * 蜂后自身回合可以已经空闲，所以单独一份，不和 {@link runningSessionPathsAtom} 混在一起。
 */
export const swarmWorkingSessionPathsAtom = atom<Set<string>>(new Set<string>());

/**
 * 列表/项目/对话清理等场景使用的忙碌集合：会话自身回合 + 工作中的蜂群。
 * 蜂群工作不锁输入栏或停止按钮，只表示这个会话还不能被当作空闲回收、清空或忽略。
 */
export const busySessionPathsAtom = atom<Set<string>>((get) => {
	const running = get(runningSessionPathsAtom);
	const swarms = get(swarmWorkingSessionPathsAtom);
	return swarms.size === 0 ? running : new Set([...running, ...swarms]);
});
