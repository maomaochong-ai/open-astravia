import { useEffect, useRef } from "react";

const FOCUSABLE_SELECTOR = [
	"a[href]",
	"button:not([disabled])",
	"input:not([disabled])",
	"select:not([disabled])",
	"textarea:not([disabled])",
	"[tabindex]:not([tabindex='-1'])",
].join(",");

/**
 * Dialog focus management: focus the container on mount, trap Tab inside, and return focus
 */
export function useDialogFocus<T extends HTMLElement>() {
	const ref = useRef<T>(null);

	useEffect(() => {
		const dialog = ref.current;
		const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		if (dialog) {
			if (!dialog.hasAttribute("tabindex")) dialog.setAttribute("tabindex", "-1");
			dialog.focus();
		}
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Tab" || !dialog) return;
			const focusables = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
			if (focusables.length === 0) {
				event.preventDefault();
				dialog.focus();
				return;
			}
			const first = focusables[0];
			const last = focusables[focusables.length - 1];
			const active = document.activeElement;
			if (event.shiftKey) {
				if (active === first || active === dialog || !dialog.contains(active)) {
					event.preventDefault();
					last?.focus();
				}
			} else if (active === last || !dialog.contains(active)) {
				event.preventDefault();
				first?.focus();
			}
		};
		dialog?.addEventListener("keydown", onKeyDown);
		return () => {
			dialog?.removeEventListener("keydown", onKeyDown);
			if (previous?.isConnected) previous.focus();
		};
	}, []);

	return ref;
}
