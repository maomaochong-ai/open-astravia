import { useTranslation } from "@astravia-org/plugin-sdk";
import { memo } from "react";
import type { ContentNodeKind, ContentNodeStatus } from "../project/types";
import { NodeKindIcon } from "./NodeKindIcon";

interface ContentNodeHeaderProps {
	kind: ContentNodeKind;
	title: string;
	status: ContentNodeStatus;
	locked: boolean;
	active: boolean;
	onToggleLock?: () => void;
	eyebrowRight?: string;
}

/**
 * Colors for active/hover states come from `.otv-node*.otv-node-eyebrow-*` CSS.
 */
export const ContentNodeHeader = memo(function ContentNodeHeader({
	kind,
	title,
	status,
	locked,
	active,
	onToggleLock,
	eyebrowRight,
}: ContentNodeHeaderProps) {
	const { t } = useTranslation();
	return (
		<div className="otv-node-eyebrow" data-active={active || undefined}>
			<div className="otv-node-eyebrow-left">
				<span className="otv-node-eyebrow-icon">
					{status === "running" ? (
						<span className="icon-[lucide--loader-circle] block size-3.5 animate-spin" aria-hidden="true" />
					) : status === "queued" ? (
						<span className="icon-[lucide--clock] block size-3.5" aria-hidden="true" />
					) : (
						<NodeKindIcon kind={kind} className="size-3.5" />
					)}
				</span>
				<span className="otv-node-eyebrow-title" title={title}>
					{title}
				</span>
			</div>
			<div className="otv-node-eyebrow-right">
				{eyebrowRight ? (
					<span className="otv-node-eyebrow-meta" data-kind="dimensions">
						{eyebrowRight}
					</span>
				) : null}
				{status !== "idle" ? (
					<span className="otv-node-eyebrow-meta" data-status={status}>
						{t(`node.status.${status}`)}
					</span>
				) : null}
				{locked ? (
					<button
						type="button"
						className="otv-node-eyebrow-icon-btn nodrag nopan"
						title={t("action.unlockNode")}
						aria-label={t("action.unlockNode")}
						onPointerDown={(event) => event.stopPropagation()}
						onClick={(event) => {
							event.stopPropagation();
							onToggleLock?.();
						}}
					>
						<span className="icon-[lucide--lock] block size-3.5" aria-hidden="true" />
					</button>
				) : null}
			</div>
		</div>
	);
});
