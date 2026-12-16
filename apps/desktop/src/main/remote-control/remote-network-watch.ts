import { networkInterfaces } from "node:os";

type InterfaceTable = ReturnType<typeof networkInterfaces>;

/**
 * Calls `onChange` when this machine's external addresses change: a Wi-Fi switch, a VPN
 * coming up, a cable plugged in. Node has no event for that, so it compares a snapshot on
 * a slow timer; reading the table is a cheap system call.
 */
export function watchNetworkChanges(
	onChange: () => void,
	options: { readonly intervalMs?: number; readonly read?: () => InterfaceTable } = {},
): () => void {
	const read = options.read ?? networkInterfaces;
	let last = addressSignature(read());
	const timer = setInterval(() => {
		const next = addressSignature(read());
		if (next === last) return;
		last = next;
		onChange();
	}, options.intervalMs ?? 10_000);
	timer.unref?.();
	return () => clearInterval(timer);
}

function addressSignature(table: InterfaceTable): string {
	const addresses: string[] = [];
	for (const [name, entries] of Object.entries(table)) {
		for (const entry of entries ?? []) {
			if (!entry.internal) addresses.push(`${name}=${entry.address}`);
		}
	}
	return addresses.sort().join(",");
}
