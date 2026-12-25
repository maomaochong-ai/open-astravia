import { useTranslation } from "@astravia-org/plugin-sdk";
import { type ReactNode, useEffect } from "react";
import { useDialogFocus } from "../canvas/use-dialog-focus";
import { RiCloseLine } from "../interactive/ig-icons";

export interface RemakeModalProps {
	title: string;
	subtitle?: string;
	size?: "sm" | "md" | "lg";
	testId?: string;
	onClose: () => void;
	children: ReactNode;
	footer?: ReactNode;
}

/** Rounded modal card shared by the Remake workbench and workspace disclosures. */
export function RemakeModal({ title, subtitle, size = "md", testId, onClose, children, footer }: RemakeModalProps) {
	const { t } = useTranslation();
	const dialogRef = useDialogFocus<HTMLDivElement>();

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			event.preventDefault();
			onClose();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [onClose]);

	return (
		<div className="otv-confirm-viewport rmk-modal-viewport" data-testid={testId ? `${testId}-viewport` : undefined}>
			<div
				className="otv-confirm-backdrop otv-modal-backdrop rmk-modal-backdrop"
				data-testid={testId ? `${testId}-backdrop` : undefined}
				onPointerDown={(event) => {
					if (event.target === event.currentTarget) onClose();
				}}
			/>
			<div
				ref={dialogRef}
				role="dialog"
				aria-modal="true"
				aria-label={title}
				className={`otv-popover rmk-modal rmk-modal-${size}`}
				data-testid={testId}
			>
				<header className="rmk-modal-head">
					<div className="rmk-modal-heading">
						<h2 className="rmk-modal-title">{title}</h2>
						{subtitle ? <p className="rmk-modal-subtitle">{subtitle}</p> : null}
					</div>
					<button
						type="button"
						className="rmk-modal-close"
						aria-label={t("remake.modal.close")}
						title={t("remake.modal.close")}
						onClick={onClose}
					>
						<RiCloseLine size={14} />
					</button>
				</header>
				<div className="rmk-modal-body">{children}</div>
				{footer ? <footer className="rmk-modal-footer">{footer}</footer> : null}
			</div>
		</div>
	);
}
