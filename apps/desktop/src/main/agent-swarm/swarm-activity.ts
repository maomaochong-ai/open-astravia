export type SwarmActivityListener = (coordinatorSessionIds: readonly string[]) => void;

/**
 * 记录哪些蜂群仍有工蜂在干活（蜂后会话可以已经空闲）。
 *
 * 独立的轻量模块，避免主进程的存续判断、存储清理和 worktree 清理为了读工作态
 * 而加载整套蜂群服务与 Electron 依赖。
 */
export class SwarmActivityRegistry {
	private working = new Set<string>();
	private readonly listeners = new Set<SwarmActivityListener>();

	reportWorkingCoordinatorSessions(coordinatorSessionIds: readonly string[]): void {
		const next = new Set(coordinatorSessionIds);
		if (next.size === this.working.size && [...next].every((id) => this.working.has(id))) return;
		this.working = next;
		const snapshot = [...next].sort();
		for (const listener of this.listeners) {
			try {
				listener(snapshot);
			} catch {
				// 监听器失败不应影响蜂群状态转换。
			}
		}
	}

	workingCoordinatorSessionIds(): readonly string[] {
		return [...this.working];
	}

	hasWorking(): boolean {
		return this.working.size > 0;
	}

	onChanged(listener: SwarmActivityListener): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}
}

export const desktopSwarmActivity = new SwarmActivityRegistry();
