import { useTranslation } from "@astravia-org/plugin-sdk";
import { type ReactNode, useEffect } from "react";
import { useDialogFocus } from "./use-dialog-focus";

export interface ConfirmDialogProps {
	title: string;
	message?: ReactNode;
	description?: string;
	error?: string;
	confirmLabel: string;
	cancelLabel?: string;
	tone?: "default" | "danger";
	/** Optional root data-testid; defaults to "confirm-dialog". */
	testId?: string;
	/** While true, confirm/cancel/backdrop/Escape are inert and the confirm button shows loadingLabel. */
	loading?: boolean;
	loadingLabel?: string;
	/** Extra data-* attributes forwarded to the dialog root. */
	popupAttrs?: Record<string, string>;
	onConfirm: () => void;
	onCancel: () => void;
}

export function ConfirmDialog({
	title,
	message,
	description,
	error,
	confirmLabel,
	cancelLabel,
	tone = "default",
	testId = "confirm-dialog",
	loading = false,
	loadingLabel,
	popupAttrs,
	onConfirm,
	onCancel,
}: ConfirmDialogProps) {
	const { t } = useTranslation();
	const dialogRef = useDialogFocus<HTMLDivElement>();

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || loading) return;
			event.preventDefault();
			onCancel();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [loading, onCancel]);

	return (
		<div className="otv-confirm-viewport" data-testid="confirm-dialog-viewport">
			<div
				className="otv-confirm-backdrop otv-modal-backdrop absolute inset-0 bg-black/45"
				data-testid="confirm-dialog-backdrop"
				onPointerDown={(event) => {
					if (!loading && event.target === event.currentTarget) onCancel();
				}}
			/>
			<div
				{...popupAttrs}
				ref={dialogRef}
				role="dialog"
				aria-modal="true"
				aria-label={title}
				className="otv-popover otv-confirm-dialog"
				data-testid={testId}
			>
				<div className="otv-confirm-body">
					<h2 className="otv-confirm-title">{title}</h2>
					{message ? <div className="otv-confirm-message">{message}</div> : null}
					{description ? <p className="otv-confirm-description">{description}</p> : null}
					{error ? <div className="otv-confirm-error">{error}</div> : null}
				</div>
				<footer className="otv-confirm-footer">
					<button
						type="button"
						className="otv-subbar-btn"
						data-testid="confirm-dialog-cancel"
						data-confirm-role="cancel"
						disabled={loading}
						onClick={() => {
							if (!loading) onCancel();
						}}
					>
						{cancelLabel ?? t("subbar.action.cancel")}
					</button>
					<button
						type="button"
						className={`otv-subbar-btn${tone === "danger" ? " otv-confirm-danger" : " otv-subbar-export-btn"}`}
						data-testid="confirm-dialog-confirm"
						data-confirm-role="confirm"
						disabled={loading}
						aria-busy={loading || undefined}
						onClick={() => {
							if (!loading) onConfirm();
						}}
					>
						{loading ? (loadingLabel ?? confirmLabel) : confirmLabel}
					</button>
				</footer>
			</div>
		</div>
	);
}
