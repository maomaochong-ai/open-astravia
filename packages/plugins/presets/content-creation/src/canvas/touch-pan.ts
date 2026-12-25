import type { Viewport } from "@xyflow/react";

export const TOUCH_PAN_THRESHOLD = 6;

export interface CanvasTouchPanOptions {
	threshold?: number;
	onPan: (viewport: Viewport) => void;
	getViewport: () => Viewport;
}

/**
 * d3-zoom only binds touchstart/touchmove listeners when `navigator.maxTouchPoints > 0`
 * or `"ontouchstart" in element`. Desktop Electron shells frequently report neither even
 * on touch-capable machines, so the canvas never receives touch panning. This controller
 * tracks single-finger touch pointers itself and translates the React Flow viewport.
 */
export class CanvasTouchPanController {
	private pointerId: number | null = null;
	private startX = 0;
	private startY = 0;
	private startViewport: Viewport | null = null;
	private active = false;
	private frame: number | null = null;
	private pending: Viewport | null = null;
	private suppressClick = false;
	private suppressTimer: ReturnType<typeof setTimeout> | null = null;

	constructor(
		private readonly container: HTMLElement,
		private readonly options: CanvasTouchPanOptions,
	) {}

	private readonly onClickCapture = (event: MouseEvent) => {
		if (!this.suppressClick) return;
		this.suppressClick = false;
		event.stopPropagation();
		event.preventDefault();
	};

	private readonly onDown = (event: PointerEvent) => {
		if (event.pointerType !== "touch" || !event.isPrimary) return;
		if (this.pointerId !== null) return;
		if (event.button !== 0) return;
		const target = event.target instanceof Element ? event.target : null;
		if (!target || !this.container.contains(target)) return;
		if (target.closest(INTERACTIVE_SELECTOR)) return;
		this.pointerId = event.pointerId;
		this.startX = event.clientX;
		this.startY = event.clientY;
		this.startViewport = this.options.getViewport();
		this.active = false;
		this.container.addEventListener("pointermove", this.onMove, { passive: false });
		window.addEventListener("pointerup", this.onUp);
		window.addEventListener("pointercancel", this.onUp);
	};

	private readonly onMove = (event: PointerEvent) => {
		if (this.pointerId === null || event.pointerId !== this.pointerId || !this.startViewport) return;
		const dx = event.clientX - this.startX;
		const dy = event.clientY - this.startY;
		if (!this.active) {
			const threshold = this.options.threshold ?? TOUCH_PAN_THRESHOLD;
			if (Math.hypot(dx, dy) < threshold) return;
			this.active = true;
			try {
				this.container.setPointerCapture?.(event.pointerId);
			} catch {
				// Synthetic or already-cancelled pointers cannot be captured; panning still works.
			}
			this.container.classList.add("is-touch-panning");
		}
		event.preventDefault();
		this.pending = {
			x: this.startViewport.x + dx,
			y: this.startViewport.y + dy,
			zoom: this.startViewport.zoom,
		};
		if (this.frame === null) {
			this.frame = requestAnimationFrame(this.flush);
		}
	};

	private readonly flush = () => {
		this.frame = null;
		if (!this.pending) return;
		const next = this.pending;
		this.pending = null;
		this.options.onPan(next);
	};

	private readonly onUp = (event: PointerEvent) => {
		if (this.pointerId !== null && event.pointerId !== this.pointerId) return;
		const wasActive = this.active;
		if (this.frame !== null) {
			cancelAnimationFrame(this.frame);
			this.frame = null;
		}
		if (this.pending) this.flush();
		this.pointerId = null;
		this.startViewport = null;
		this.active = false;
		this.pending = null;
		this.container.removeEventListener("pointermove", this.onMove);
		window.removeEventListener("pointerup", this.onUp);
		window.removeEventListener("pointercancel", this.onUp);
		this.container.classList.remove("is-touch-panning");
		if (wasActive) {
			this.suppressClick = true;
			if (this.suppressTimer !== null) clearTimeout(this.suppressTimer);
			this.suppressTimer = setTimeout(() => {
				this.suppressClick = false;
				this.suppressTimer = null;
			}, 120);
		}
	};

	attach(): () => void {
		this.container.addEventListener("pointerdown", this.onDown);
		this.container.addEventListener("click", this.onClickCapture, true);
		return () => {
			this.detach();
		};
	}

	detach(): void {
		this.container.removeEventListener("pointerdown", this.onDown);
		this.container.removeEventListener("click", this.onClickCapture, true);
		if (this.pointerId !== null) {
			this.onUp({ pointerId: this.pointerId } as PointerEvent);
		}
		if (this.suppressTimer !== null) {
			clearTimeout(this.suppressTimer);
			this.suppressTimer = null;
		}
		this.suppressClick = false;
	}
}

const INTERACTIVE_SELECTOR = [
	"button",
	"a",
	"input",
	"textarea",
	"select",
	"summary",
	"[contenteditable='true']",
	".otv-node-actions",
	".otv-param-dock",
	".otv-drawer",
	".otv-canvas-bottom-bar",
	".otv-canvas-doc-tabs",
	".otv-rail",
	".react-flow__handle",
	".react-flow__resize-control",
	".react-flow__controls",
	".react-flow__minimap",
	".otv-asset-selection-bar",
].join(",");

export function attachCanvasTouchPan(
	container: HTMLElement,
	options: CanvasTouchPanOptions,
): () => void {
	return new CanvasTouchPanController(container, options).attach();
}
