export interface RendererSuspensionOptions {
	/** 隐藏多久后回收渲染进程。 */
	readonly delayMs: number;
	/** 检查发现仍有工作占用时，隔多久再试。 */
	readonly retryMs: number;
	/** 有运行中回合、未保存修改、终端等需要保留渲染进程的工作时返回 true。 */
	readonly isBlocked: () => boolean;
	/**
	 * 真正回收隐藏窗口的渲染进程，返回是否确实回收了。
	 * 窗口其实还可见（只是被别的窗口挡住）时返回 false，不得记成已回收，否则下次显示会白白重载。
	 */
	readonly suspend: () => boolean;
	readonly setTimer?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
	readonly clearTimer?: (timer: ReturnType<typeof setTimeout>) => void;
}

/**
 * 隐藏窗口的渲染进程回收调度。
 *
 * 只在隐藏期间计时，重新显示会取消；需要保留渲染进程的工作（未保存草稿、
 * 文件编辑、终端、运行中的回合）会跳过并在稍后重试。
 */
export class RendererSuspensionController {
	private timer: ReturnType<typeof setTimeout> | undefined;
	private suspended = false;
	private disposed = false;
	private readonly setTimer: NonNullable<RendererSuspensionOptions["setTimer"]>;
	private readonly clearTimer: NonNullable<RendererSuspensionOptions["clearTimer"]>;

	constructor(private readonly options: RendererSuspensionOptions) {
		this.setTimer = options.setTimer ?? ((callback, ms) => setTimeout(callback, ms));
		this.clearTimer = options.clearTimer ?? ((timer) => clearTimeout(timer));
	}

	onHidden(): void {
		if (this.disposed || this.suspended) return;
		this.schedule(this.options.delayMs);
	}

	onShown(): void {
		this.clearScheduled();
	}

	isSuspended(): boolean {
		return this.suspended;
	}

	/** 显示窗口时调用；返回本次是否确实处于已回收状态，由调用方触发重新加载。 */
	takeSuspension(): boolean {
		if (!this.suspended) return false;
		this.suspended = false;
		return true;
	}

	dispose(): void {
		this.disposed = true;
		this.clearScheduled();
	}

	private schedule(delayMs: number): void {
		this.clearScheduled();
		this.timer = this.setTimer(() => {
			this.timer = undefined;
			if (this.disposed || this.suspended) return;
			if (this.options.isBlocked()) {
				this.schedule(this.options.retryMs);
				return;
			}
			if (!this.options.suspend()) {
				// macOS 上被遮挡的窗口也会发 hide，之后真正隐藏时不再补发，所以要继续计时。
				this.schedule(this.options.delayMs);
				return;
			}
			this.suspended = true;
		}, delayMs);
	}

	private clearScheduled(): void {
		if (this.timer === undefined) return;
		this.clearTimer(this.timer);
		this.timer = undefined;
	}
}
