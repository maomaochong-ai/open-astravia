import type {
	PluginCommandRunOptions,
	PluginCommandRunResult,
	PluginCommandSpawnHandle,
	PluginCommandSpawnOptions,
} from "./command.js";
import type { Disposable } from "./disposable.js";

/** `"missing"` is only reported for providers declared `optional`: not found, and not installed by itself. */
export type PluginCliProviderPhase =
	| "disabled"
	| "checking"
	| "missing"
	| "installing"
	| "verifying"
	| "ready"
	| "failed";

export interface PluginCliProviderStatus {
	providerId: string;
	phase: PluginCliProviderPhase;
	message?: string;
	/** Version found in the probe output, when it contains one. Plugin API `^2.23.0`. */
	version?: string;
	recentOutput: string;
}

/** Host-managed CLI dependency declared by `plugin.json#providers.cli`. */
export interface PluginCliProviderApi {
	getStatus(providerId: string): Promise<PluginCliProviderStatus>;
	onStatusChanged(listener: (status: PluginCliProviderStatus) => void): Disposable;
	/** Probe again. Required providers are installed when missing; optional ones are only probed. */
	retry(providerId: string): Promise<void>;
	/**
	 * Run the declared installer unless the CLI is already available. Call it from a user action.
	 * Follow progress with {@link onStatusChanged}. Requires Plugin API `^2.23.0`.
	 */
	install(providerId: string): Promise<void>;
	run(
		providerId: string,
		args?: string[],
		options?: PluginCommandRunOptions,
	): Promise<PluginCommandRunResult>;
	spawn(
		providerId: string,
		args?: string[],
		options?: PluginCommandSpawnOptions,
	): Promise<PluginCommandSpawnHandle>;
}
