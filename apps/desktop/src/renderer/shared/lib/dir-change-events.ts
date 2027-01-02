/**
 * 目录变更事件的渲染进程共享订阅。
 *
 * 预加载层每个 `window.astravia.fs.onDirChanged` 调用都会在 ipcRenderer 上挂一个独立监听；
 * 文件树、每个文件预览标签、编辑器与插件各自订阅时，打开的标签越多监听器越多，
 * 事件到达后还要逐个回调。这里统一成一个 IPC 监听，分发给所有活跃订阅者，
 * 最后一个订阅者释放时立即撤掉。
 */
const listeners = new Set<(dirPath: string) => void>();
let unsubscribeIpc: (() => void) | null = null;

export function subscribeDirChanged(listener: (dirPath: string) => void): () => void {
	listeners.add(listener);
	if (!unsubscribeIpc) {
		unsubscribeIpc = window.astravia.fs.onDirChanged((dirPath) => {
			for (const current of [...listeners]) {
				try {
					current(dirPath);
				} catch (error) {
					console.error("[dir-change] listener failed", error);
				}
			}
		});
	}
	return () => {
		if (!listeners.delete(listener)) return;
		if (listeners.size > 0 || !unsubscribeIpc) return;
		unsubscribeIpc();
		unsubscribeIpc = null;
	};
}
