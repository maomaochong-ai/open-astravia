import { disposeHighlighter, preloadHighlighter } from "@pierre/diffs";

export const DEFAULT_DIFF_HIGHLIGHTER_IDLE_DISPOSE_MS = 60_000;

export interface DiffHighlighterLifecycleOptions {
	readonly idleDisposeMs?: number;
	readonly preload?: () => Promise<void> | void;
	readonly dispose?: () => Promise<void> | void;
}

/**
 * Keeps the module-level Shiki highlighter of `@pierre/diffs` loaded while a Git panel is mounted and
 * disposes it after an idle period without one, matching the host Shiki lifecycle.
 *
 * The panel holds it rather than each diff: a diff mounted while the highlighter is not loaded stays
 * blank until another file is picked, so it has to be warm before the first diff and between diffs.
 */
export class DiffHighlighterLifecycle {
	private activeCount = 0;
	private idleTimer: ReturnType<typeof setTimeout> | null = null;
	private readonly idleDisposeMs: number;
	private readonly preloadFn: () => Promise<void> | void;
	private readonly disposeFn: () => Promise<void> | void;

	constructor(options: DiffHighlighterLifecycleOptions = {}) {
		this.idleDisposeMs = options.idleDisposeMs ?? DEFAULT_DIFF_HIGHLIGHTER_IDLE_DISPOSE_MS;
		this.preloadFn =
			options.preload ?? (() => preloadHighlighter({ themes: ["dark-plus", "light-plus"], langs: ["text"] }));
		this.disposeFn = options.dispose ?? (() => disposeHighlighter());
	}

	acquire(): () => void {
		this.activeCount += 1;
		this.clearTimer();
		void this.preloadFn();
		let released = false;
		return () => {
			if (released) return;
			released = true;
			this.activeCount = Math.max(0, this.activeCount - 1);
			if (this.activeCount === 0) this.scheduleDispose();
		};
	}

	disposeNow(): void {
		this.clearTimer();
		if (this.activeCount > 0) return;
		try {
			void Promise.resolve(this.disposeFn()).catch(() => undefined);
		} catch {
			// Best-effort cleanup; the next panel mount recreates the highlighter lazily.
		}
	}

	private clearTimer(): void {
		if (this.idleTimer !== null) {
			clearTimeout(this.idleTimer);
			this.idleTimer = null;
		}
	}

	private scheduleDispose(): void {
		this.clearTimer();
		if (this.idleDisposeMs <= 0) return;
		this.idleTimer = setTimeout(() => {
			this.idleTimer = null;
			this.disposeNow();
		}, this.idleDisposeMs);
		(this.idleTimer as unknown as { unref?: () => void }).unref?.();
	}
}

const sharedDiffHighlighterLifecycle = new DiffHighlighterLifecycle();

export function acquireDiffHighlighter(): () => void {
	return sharedDiffHighlighterLifecycle.acquire();
}
