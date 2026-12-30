import type { IconLinkRow } from "@astravia-org/theme-ui/shared";
import { atom, getDefaultStore } from "jotai";

export type ToastVariant = "info" | "success" | "warning" | "error";

export interface ToastAction {
	label: string;
	onClick: () => void;
}

export interface ToastItem {
	id: string;
	/** 见 {@link ShowToastInput.key}。 */
	key?: string;
	variant: ToastVariant;
	/** 图片地址，代替状态图标；用于有自己标志的来源。 */
	icon?: string;
	/** Optional bold title rendered above the message. */
	title?: string;
	message: string;
	/** 正文下的可点条目，点开不收起提示。 */
	links?: readonly IconLinkRow[];
	/** Auto-dismiss delay in ms; 0 keeps it until manually dismissed. */
	durationMs: number;
	/** Optional single action button (e.g. "前往设置"). */
	action?: ToastAction;
	/** 用户点关闭按钮时调用；到时间或由代码收起时不调用。 */
	onClose?: () => void;
}

/** Live toast stack, newest last. Rendered by the global {@link Toaster}. */
export const toastsAtom = atom<ToastItem[]>([]);

export interface ShowToastInput {
	/** 同 key 的提示还在屏幕上时原地更新，不再叠一条；用于会反复触发的同一个问题。 */
	key?: string;
	variant?: ToastVariant;
	/** 图片地址，代替状态图标；用于有自己标志的来源。 */
	icon?: string;
	title?: string;
	message: string;
	/** 正文下的可点条目，点开不收起提示。 */
	links?: readonly IconLinkRow[];
	durationMs?: number;
	action?: ToastAction;
	/** 用户点关闭按钮时调用；到时间或由代码收起时不调用。 */
	onClose?: () => void;
}

const DEFAULT_DURATION_MS = 4000;
const timers = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * Imperatively push a toast onto the global stack. Usable from anywhere
 * (event handlers, plugin gating, IPC callbacks) without a React context.
 * Returns the toast id so callers can dismiss it early.
 */
export function showToast(input: ShowToastInput): string {
	const store = getDefaultStore();
	const existing = store.get(toastsAtom);
	const variant = input.variant ?? "info";
	const sameKey = input.key === undefined ? undefined : existing.find((entry) => entry.key === input.key);
	// 同一提示反复触发（例如网络断开时连点几次拉取）只保留最新一条：
	// 否则常驻的错误 toast 会一直叠在右下角，直到用户逐条关闭。
	const duplicate =
		sameKey ??
		existing.find(
			(entry) => entry.variant === variant && entry.title === input.title && entry.message === input.message,
		);
	const id = duplicate?.id ?? crypto.randomUUID();
	clearToastTimer(id);
	const durationMs = input.durationMs ?? DEFAULT_DURATION_MS;
	const item: ToastItem = {
		id,
		key: input.key,
		variant,
		icon: input.icon,
		title: input.title,
		message: input.message,
		links: input.links,
		durationMs,
		action: input.action,
		onClose: input.onClose,
	};
	if (sameKey) {
		store.set(
			toastsAtom,
			existing.map((entry) => (entry.id === id ? item : entry)),
		);
	} else if (duplicate) {
		store.set(toastsAtom, existing.filter((entry) => entry.id !== duplicate.id).concat(item));
	} else {
		store.set(toastsAtom, existing.concat(item));
	}
	if (durationMs > 0) {
		timers.set(
			id,
			setTimeout(() => dismissToast(id), durationMs),
		);
	}
	return id;
}

function clearToastTimer(id: string): void {
	const timer = timers.get(id);
	if (timer) {
		clearTimeout(timer);
		timers.delete(id);
	}
}

/** 提示还在屏幕上，没被用户关掉也没到时间。 */
export function isToastVisible(id: string): boolean {
	return getDefaultStore()
		.get(toastsAtom)
		.some((toast) => toast.id === id);
}

export function dismissToast(id: string): void {
	clearToastTimer(id);
	getDefaultStore().set(toastsAtom, (prev) => prev.filter((toast) => toast.id !== id));
}
