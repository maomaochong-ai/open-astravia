const WINDOW_MS = 10 * 60_000;
const MAX_PER_WINDOW = 5;

/** 后台任务出错时可能反复通知；每个插件一段时间内只放行几条，多出来的仍有应用内提示。 */
export class PluginNotificationLimiter {
	private readonly sent = new Map<string, number[]>();

	tryAcquire(pluginId: string): boolean {
		const now = Date.now();
		const recent = (this.sent.get(pluginId) ?? []).filter((at) => now - at < WINDOW_MS);
		const allowed = recent.length < MAX_PER_WINDOW;
		this.sent.set(pluginId, allowed ? [...recent, now] : recent);
		return allowed;
	}
}
