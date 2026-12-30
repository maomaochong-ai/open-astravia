/**
 * 渲染进程按需拉取当前忙碌会话路径：会话自身回合 + 仍有工蜂在干活的蜂巢蜂后会话。
 * 只读快照场景（清理、搬会话、删 worktree）用它，避免把工作中的蜂群当成空闲。
 */
export async function listBusySessionPaths(): Promise<string[]> {
	const [running, swarmWorking] = await Promise.all([
		window.astravia.session.listRunning().catch(() => [] as string[]),
		Promise.resolve()
			.then(() => window.astravia.session.listSwarmWorking())
			.catch(() => [] as string[]),
	]);
	return [...new Set([...running, ...swarmWorking])];
}
