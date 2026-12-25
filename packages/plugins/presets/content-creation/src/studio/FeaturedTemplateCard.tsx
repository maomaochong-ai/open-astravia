import { useTranslation } from "@astravia-org/plugin-sdk";
import { RiPlayFill } from "../interactive/ig-icons";
import { TemplateCoverImage } from "./template-cover-image";
import type { ResolvedTemplateMode } from "./template-helpers";

interface FeaturedTemplateCardProps {
	mode: ResolvedTemplateMode;
	title: string;
	subtitle: string;
	metaLine: string;
	coverImage?: string;
	coverPosition?: string;
	posterGradient?: string;
	hasSample: boolean;
	preview?: { label: string; testId: string; showPlay: boolean; onOpen: () => void };
	actionTestId?: string;
	actionLabel: string;
	disabled: boolean;
	loading?: boolean;
	onUse: () => void;
	cardTestId?: string;
}

/**
 */
export function FeaturedTemplateCard({
	mode,
	title,
	subtitle,
	metaLine,
	coverImage,
	coverPosition,
	posterGradient,
	hasSample,
	preview,
	actionTestId,
	actionLabel,
	disabled,
	loading,
	onUse,
	cardTestId,
}: FeaturedTemplateCardProps) {
	const { t } = useTranslation();
	const fallback = (
		<span className="otv-featured-fallback" aria-hidden>
			{title}
		</span>
	);
	const actionText = mode === "canvas" ? t("studio.templates.card.use") : t("studio.templates.card.remix");
	const action = (
		<span className={`ig-btn ig-btn-primary ig-btn-lg${loading ? " is-loading" : ""}`}>{actionText}</span>
	);

	return (
		<article className="otv-featured-card" data-has-sample={hasSample} data-mode={mode} data-testid={cardTestId}>
			<div className="otv-featured-cover" style={{ background: posterGradient }}>
				{coverImage ? (
					<TemplateCoverImage src={coverImage} objectPosition={coverPosition} fallback={fallback} />
				) : (
					fallback
				)}
				<button
					type="button"
					className="otv-featured-poster"
					data-testid={preview?.testId ?? actionTestId}
					aria-label={preview?.label ?? actionLabel}
					disabled={!preview && disabled}
					onClick={preview?.onOpen ?? onUse}
				>
					{preview?.showPlay ? (
						<span className="otv-featured-play" aria-hidden>
							<RiPlayFill size={18} />
						</span>
					) : null}
					{!preview ? (
						<span className="otv-featured-use" aria-hidden>
							{action}
						</span>
					) : null}
				</button>
				{preview ? (
					<button
						type="button"
						className="otv-featured-use"
						data-testid={actionTestId}
						aria-label={actionLabel}
						disabled={disabled || loading}
						onClick={onUse}
					>
						{action}
					</button>
				) : null}
			</div>
			<div className="otv-featured-copy">
				<h3 title={title}>
					<button
						type="button"
						className="otv-featured-title-btn"
						disabled={!preview && disabled}
						onClick={preview?.onOpen ?? onUse}
					>
						{title}
					</button>
				</h3>
				<p className="otv-featured-meta" title={subtitle || metaLine}>
					<span className="otv-featured-dot" data-mode={mode} aria-hidden />
					<span className="otv-featured-meta-text">{metaLine}</span>
				</p>
			</div>
		</article>
	);
}
