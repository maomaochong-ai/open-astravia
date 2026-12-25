import { useTranslation } from "@astravia-org/plugin-sdk";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { useDialogFocus } from "./use-dialog-focus";
import { getPluginPortalTarget } from "./plugin-portal";

export interface MediaLightboxProps {
	url: string;
	kind: "image" | "video";
	title?: string;
	subtitle?: string;
	onClose: () => void;
}

export function MediaLightbox({ url, kind, title, subtitle, onClose }: MediaLightboxProps) {
	const { t } = useTranslation();
	const dialogRef = useDialogFocus<HTMLDivElement>();
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			event.preventDefault();
			event.stopPropagation();
			onClose();
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () => window.removeEventListener("keydown", onKeyDown, true);
	}, [onClose]);
	const label = title ?? t("mediaLightbox.preview");
	const dialog = (
		<div
			ref={dialogRef}
			className="otv-lightbox-backdrop"
			role="dialog"
			aria-modal="true"
			aria-label={label}
			data-testid="media-lightbox"
			onClick={onClose}
		>
			<div className="otv-lightbox-shell" onClick={(event) => event.stopPropagation()}>
				<div className="otv-lightbox-bar">
					<div style={{ display: "flex", flexDirection: "column", gap: "var(--od-space-2)", minWidth: 0 }}>
						<strong
							style={{
								fontSize: "var(--od-text-md)",
								overflow: "hidden",
								textOverflow: "ellipsis",
								whiteSpace: "nowrap",
							}}
						>
							{label}
						</strong>
						{subtitle ? (
							<span className="otv-subtle" style={{ fontSize: "var(--od-text-xs)" }}>
								{subtitle}
							</span>
						) : null}
					</div>
					<div style={{ display: "flex", alignItems: "center", gap: "var(--od-space-6)", flexShrink: 0 }}>
						<a className="otv-btn" href={url} download style={{ height: 30 }}>
							<span>{kind === "video" ? "MP4" : "PNG"}</span>
						</a>
						<button
							type="button"
							className="otv-icon-btn"
							aria-label={t("action.close")}
							title={t("action.close")}
							onClick={onClose}
						>
							<span className="icon-[lucide--x] block size-4" aria-hidden="true" />
						</button>
					</div>
				</div>
				<div className="otv-lightbox-stage">
					{kind === "video" ? (
						<video key={url} src={url} controls autoPlay playsInline className="otv-lightbox-media" />
					) : (
						<img src={url} alt={label} className="otv-lightbox-media" />
					)}
				</div>
			</div>
		</div>
	);
	const target = getPluginPortalTarget();
	return target ? createPortal(dialog, target) : dialog;
}
