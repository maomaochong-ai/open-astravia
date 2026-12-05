import type { TransportStatus } from "./host-protocol.js";

/**
 * The current health snapshot of the IM bridge sidecar. Updated from
 * stdout events (status, metric) and exposed to renderer via IPC.
 */
export interface ImBridgeStatus {
	transport: TransportStatus;
	lastError?: string;
	lastErrorAt?: string;
	activeSessions: number;
	sidecarPid?: number;
	sidecarStartedAt?: string;
	consecutiveStartFailures: number;
	binaryPath?: string;
	/** 当前渠道的自动化结果接收对话；未选定时不出现。 */
	automationDeliveryChat?: { explicit: boolean; setAt: string };
}

export function defaultStatus(): ImBridgeStatus {
	return {
		transport: "offline",
		activeSessions: 0,
		consecutiveStartFailures: 0,
	};
}

/**
 * In-memory pub/sub for status snapshots. Subscribers receive a copy of
 * the current snapshot whenever any field changes.
 */
export class StatusStore {
	private state: ImBridgeStatus = defaultStatus();
	private subscribers = new Set<(snapshot: ImBridgeStatus) => void>();

	get(): ImBridgeStatus {
		return { ...this.state };
	}

	patch(update: Partial<ImBridgeStatus>): void {
		this.state = { ...this.state, ...update };
		const snap = this.get();
		for (const sub of this.subscribers) {
			try {
				sub(snap);
			} catch {
				// ignore
			}
		}
	}

	subscribe(handler: (snapshot: ImBridgeStatus) => void): () => void {
		this.subscribers.add(handler);
		return () => {
			this.subscribers.delete(handler);
		};
	}

	reset(): void {
		this.state = defaultStatus();
	}
}
