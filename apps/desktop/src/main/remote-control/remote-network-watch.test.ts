import type { NetworkInterfaceInfo } from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { watchNetworkChanges } from "./remote-network-watch.js";

function entry(address: string, internal = false): NetworkInterfaceInfo {
	return { address, internal, family: "IPv4", netmask: "255.255.255.0", mac: "00:00:00:00:00:00", cidr: null };
}

describe("watchNetworkChanges", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it("reports a changed external address once, and ignores loopback and reordering", () => {
		let table: Record<string, NetworkInterfaceInfo[]> = {
			lo0: [entry("127.0.0.1", true)],
			en0: [entry("192.168.1.20")],
			utun4: [entry("100.64.0.3")],
		};
		const changes: number[] = [];
		const stop = watchNetworkChanges(() => changes.push(Date.now()), { intervalMs: 1_000, read: () => table });

		table = { utun4: [entry("100.64.0.3")], en0: [entry("192.168.1.20")], lo0: [entry("127.0.0.2", true)] };
		vi.advanceTimersByTime(1_000);
		expect(changes).toHaveLength(0);

		table = { en0: [entry("10.0.0.7")], utun4: [entry("100.64.0.3")] };
		vi.advanceTimersByTime(3_000);
		expect(changes).toHaveLength(1);

		stop();
		table = {};
		vi.advanceTimersByTime(3_000);
		expect(changes).toHaveLength(1);
	});
});
