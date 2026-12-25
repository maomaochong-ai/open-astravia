import { useTranslation } from "@astravia-org/plugin-sdk";
import { type ReactNode, useEffect } from "react";

export interface FloatingDrawerShellProps {
	ariaLabel: string;
	title: string;
	count?: number;
	headerActions?: ReactNode;
	pinned?: boolean;
	expanded?: boolean;
	onTogglePin?: () => void;
	onToggleExpand?: () => void;
	onClose: () => void;
	children: ReactNode;
}

export function FloatingDrawerShell({ ariaLabel, title, count, headerActions, pinned = false, expanded = false, onTogglePin, onToggleExpand, onClose, children }: FloatingDrawerShellProps) {
	const { t } = useTranslation();
	useEffect(() => {
		if (pinned) return;
		const onPointerDown = (event: PointerEvent) => {
			const target = event.target;
			if (!(target instanceof Element)) return;
			if (
				target.closest(".otv-drawer") ||
				target.closest(".otv-rail") ||
				target.closest(".otv-popover") ||
				target.closest(".otv-modal-backdrop") ||
				target.closest(".otv-lightbox-backdrop")
			) {
				return;
			}
			onClose();
		};
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
			if (document.querySelector(".otv-modal-backdrop, .otv-lightbox-backdrop, .otv-popover")) return;
			event.preventDefault();
			onClose();
		};
		window.addEventListener("pointerdown", onPointerDown, true);
		window.addEventListener("keydown", onKeyDown, false);
		return () => {
			window.removeEventListener("pointerdown", onPointerDown, true);
			window.removeEventListener("keydown", onKeyDown, false);
		};
	}, [onClose, pinned]);

	return (
		<aside
			className={`otv-drawer ${pinned ? "otv-drawer-pinned" : "otv-drawer-floating"}${expanded ? " otv-drawer-expanded" : ""}`}
			aria-label={ariaLabel}
			data-drawer-mode={pinned ? "pinned" : "floating"}
			data-testid="canvas-drawer"
		>
			<div className="otv-drawer-header">
				<div className="otv-drawer-title-group">
					<h3 className="otv-drawer-title">{title}</h3>
					{typeof count === "number" ? (
						<span className="otv-badge" data-testid="canvas-drawer-count">
							{count}
						</span>
					) : null}
				</div>
				<div className="otv-drawer-header-actions">
					{headerActions}
					{onToggleExpand ? (
						<button
							type="button"
							className="otv-rail-icon-btn"
							title={t(expanded ? "canvas.drawer.collapse" : "canvas.drawer.expand")}
							aria-label={t(expanded ? "canvas.drawer.collapse" : "canvas.drawer.expand")}
							aria-pressed={expanded}
							data-testid="canvas-drawer-expand"
							onClick={onToggleExpand}
						>
							<span className={expanded ? "icon-[lucide--minimize-2] block size-4" : "icon-[lucide--maximize-2] block size-4"} aria-hidden="true" />
						</button>
					) : null}
					{onTogglePin ? (
						<button
							type="button"
							className="otv-rail-icon-btn"
							title={t(pinned ? "canvas.drawer.unpin" : "canvas.drawer.pin")}
							aria-label={t(pinned ? "canvas.drawer.unpin" : "canvas.drawer.pin")}
							aria-pressed={pinned}
							data-testid="canvas-drawer-pin"
							onClick={onTogglePin}
						>
							<span className={pinned ? "icon-[lucide--pin-off] block size-4" : "icon-[lucide--pin] block size-4"} aria-hidden="true" />
						</button>
					) : null}
					<button
						type="button"
						className="otv-rail-icon-btn"
						title={t("canvas.drawer.close")}
						aria-label={t("canvas.drawer.close")}
						data-testid="canvas-drawer-close"
						onClick={onClose}
					>
						<span className="icon-[lucide--x] block size-4" aria-hidden="true" />
					</button>
				</div>
			</div>
			<div className="otv-drawer-body">{children}</div>
		</aside>
	);
}
