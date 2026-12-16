type SSEEventHandler = (data: unknown) => void;

export type SSEConnectionState = "disconnected" | "connecting" | "connected";

export interface SSEClient {
	connect: () => void;
	disconnect: () => void;
	on: (eventType: string, handler: SSEEventHandler) => () => void;
	getState: () => SSEConnectionState;
	onStateChange: (handler: (state: SSEConnectionState) => void) => () => void;
}

/**
 * 事件流由主进程持有上游连接（令牌只在主进程出现），渲染层只做分发。
 * 重连与退避也在主进程完成，这里只把状态与事件同步到 atom。
 */
export function createSSEClient(): SSEClient {
	let state: SSEConnectionState = "disconnected";
	let started = false;
	let detach: (() => void) | null = null;

	const listeners = new Map<string, Set<SSEEventHandler>>();
	const stateListeners = new Set<(state: SSEConnectionState) => void>();

	function setState(newState: SSEConnectionState): void {
		if (state === newState) return;
		state = newState;
		for (const listener of stateListeners) {
			listener(newState);
		}
	}

	function emit(eventType: string, data: unknown): void {
		const handlers = listeners.get(eventType);
		if (!handlers) return;
		for (const handler of handlers) {
			try {
				handler(data);
			} catch (err) {
				console.error(`[SSE] handler error for "${eventType}":`, err);
			}
		}
	}

	function connect(): void {
		if (started) return;
		const cloud = window.astravia?.cloud;
		if (!cloud) return;
		started = true;
		const offEvent = cloud.onEvent((ev) => emit(ev.event, ev.data));
		const offState = cloud.onState((next) => setState(next));
		detach = () => {
			offEvent();
			offState();
		};
		cloud.startEvents().catch((err: unknown) => {
			console.error("[SSE] startEvents failed:", err);
			disconnect();
		});
	}

	function disconnect(): void {
		if (detach) {
			detach();
			detach = null;
		}
		if (started) {
			started = false;
			void window.astravia?.cloud?.stopEvents().catch((err: unknown) => {
				console.warn("[SSE] stopEvents failed:", err);
			});
		}
		setState("disconnected");
	}

	function on(eventType: string, handler: SSEEventHandler): () => void {
		let handlers = listeners.get(eventType);
		if (!handlers) {
			handlers = new Set();
			listeners.set(eventType, handlers);
		}
		handlers.add(handler);
		return () => {
			handlers?.delete(handler);
			if (handlers?.size === 0) {
				listeners.delete(eventType);
			}
		};
	}

	return {
		connect,
		disconnect,
		on,
		getState: () => state,
		onStateChange: (handler) => {
			stateListeners.add(handler);
			return () => stateListeners.delete(handler);
		},
	};
}
