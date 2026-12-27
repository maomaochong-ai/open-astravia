/**
 * 会话级额外只读根目录的附加来源。
 *
 * 桌面运行时只安装一个 `setSandboxSessionReadRootResolver`（同空间兄弟项目用它）。
 * 蜂巢等需要给特定会话追加只读根目录（如「沙箱只读路径」设置）的模块在这里登记，
 * 由组装处合并进同一个解析器；解析器在每次 read 时实时取值，设置变更立即生效。
 */
type SessionReadRootProvider = () => readonly string[];

const providers = new Map<string, Set<SessionReadRootProvider>>();

/** 为某个会话登记只读根目录来源；返回的函数用于释放（会话销毁时调用）。 */
export function registerSessionReadRoots(sessionId: string, provider: SessionReadRootProvider): () => void {
	const bucket = providers.get(sessionId) ?? new Set<SessionReadRootProvider>();
	bucket.add(provider);
	providers.set(sessionId, bucket);
	return () => {
		const current = providers.get(sessionId);
		if (!current) return;
		current.delete(provider);
		if (current.size === 0) providers.delete(sessionId);
	};
}

/** 读取某个会话已登记的附加只读根目录。 */
export function readRegisteredSessionReadRoots(sessionId: string): readonly string[] {
	const bucket = providers.get(sessionId);
	if (!bucket) return [];
	return Array.from(new Set(Array.from(bucket, (provider) => provider()).flat()));
}
