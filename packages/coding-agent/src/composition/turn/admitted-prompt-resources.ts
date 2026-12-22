import { capturePromptResourceSource, snapshotPromptResourceSource } from "../../model-context/prompt-snapshot.js";
import type { CodingAgentPromptResourceSource } from "../../runtime-contracts/index.js";

export interface AdmittedPromptResourcesOptions {
	/**
	 * 资源刷新很慢时（远程 SSH 扫描）不阻塞 admission：本轮沿用上一次快照，
	 * 后台扫描完成后由下一次 admission 发布。
	 */
	readonly deferredRefresh?: boolean;
}

/** Session admission owns refresh; all binders consume the same materialized resources. */
export class AdmittedPromptResources {
	readonly source: CodingAgentPromptResourceSource;
	private current: CodingAgentPromptResourceSource;
	private pending: CodingAgentPromptResourceSource | undefined;
	private refreshing: Promise<void> | undefined;
	/** Invalidates an in-flight background scan when explicit plugin reconfiguration resets resources. */
	private generation = 0;
	private readonly deferredRefresh: boolean;

	constructor(
		private readonly raw: CodingAgentPromptResourceSource,
		options: AdmittedPromptResourcesOptions = {},
	) {
		// Assembly reads the already loaded catalog before the first admission.
		this.current = snapshotPromptResourceSource(raw);
		this.deferredRefresh = options.deferredRefresh === true;
		this.source = {
			getAgentsFiles: () => this.current.getAgentsFiles(),
			getAppendSystemPrompt: () => this.current.getAppendSystemPrompt(),
			getSkills: () => this.current.getSkills(),
			getSystemPrompt: () => this.current.getSystemPrompt(),
			refreshSkillsIfChanged: async (signal) => {
				signal?.throwIfAborted();
				return false;
			},
			refreshContextResourcesIfChanged: async (signal) => {
				signal?.throwIfAborted();
				return false;
			},
			setRuntimeSkillPaths: async (paths, signal) => {
				await raw.setRuntimeSkillPaths(paths, signal);
				signal?.throwIfAborted();
				// Explicit plugin reconfiguration also updates the unbound tool catalog.
				// The loader has already validated these paths; bound Turns keep their copy.
				this.generation += 1;
				this.pending = undefined;
				this.current = snapshotPromptResourceSource(raw);
			},
		};
	}

	async refresh(signal?: AbortSignal): Promise<void> {
		if (this.pending) {
			this.current = this.pending;
			this.pending = undefined;
		}
		if (this.deferredRefresh) {
			this.refreshInBackground();
			return;
		}
		const next = await capturePromptResourceSource(this.raw, signal);
		signal?.throwIfAborted();
		// Publish only after the entire refresh succeeds. Existing bound consumers
		// retain their copies even when the next admission publishes new resources.
		this.current = next;
	}

	private refreshInBackground(): void {
		if (this.refreshing) return;
		const generation = this.generation;
		const run = capturePromptResourceSource(this.raw)
			.then((next) => {
				if (generation === this.generation) this.pending = next;
			})
			.catch(() => undefined);
		this.refreshing = run;
		void run.then(() => {
			if (this.refreshing === run) this.refreshing = undefined;
		});
	}
}
