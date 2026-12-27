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
 * Colors for active/hover states come from `.cc-node*.cc-node-eyebrow-*` CSS.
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
		<div className="cc-node-eyebrow" data-active={active || undefined}>
			<div className="cc-node-eyebrow-left">
				<span className="cc-node-eyebrow-icon">
					{status === "running" ? (
						<span className="icon-[lucide--loader-circle] block size-3.5 animate-spin" aria-hidden="true" />
					) : status === "queued" ? (
						<span className="icon-[lucide--clock] block size-3.5" aria-hidden="true" />
					) : (
						<NodeKindIcon kind={kind} className="size-3.5" />
					)}
				</span>
				<span className="cc-node-eyebrow-title" title={title}>
					{title}
				</span>
			</div>
			<div className="cc-node-eyebrow-right">
				{eyebrowRight ? (
					<span className="cc-node-eyebrow-meta" data-kind="dimensions">
						{eyebrowRight}
					</span>
				) : null}
				{status !== "idle" ? (
					<span className="cc-node-eyebrow-meta" data-status={status}>
						{t(`node.status.${status}`)}
					</span>
				) : null}
				{locked ? (
					<button
						type="button"
						className="cc-node-eyebrow-icon-btn nodrag nopan"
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
