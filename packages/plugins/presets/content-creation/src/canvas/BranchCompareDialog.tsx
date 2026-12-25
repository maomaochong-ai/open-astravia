import { useTranslation } from "@astravia-org/plugin-sdk";
import { useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import { NodeKindIcon } from "../node/NodeKindIcon";
import type { ContentAsset, ContentNode, ContentNodeKind } from "../project/types";
import type { DirectorBranches } from "./director-branches";
import { getPluginPortalTarget } from "./plugin-portal";
import { useDialogFocus } from "./use-dialog-focus";

export interface BranchCompareDialogProps {
	branches: DirectorBranches;
	nodes: readonly ContentNode[];
	assets: readonly ContentAsset[];
	assetPreviewUrls: ReadonlyMap<string, string>;
	onLocateNode: (nodeId: string) => void;
	onClose: () => void;
}

const VISUAL_KINDS = new Set<ContentNodeKind>(["image-generator", "video-generator", "stage3d", "editor"]);

export function BranchCompareDialog({
	branches,
	nodes,
	assets,
	assetPreviewUrls,
	onLocateNode,
	onClose,
}: BranchCompareDialogProps) {
	const { t } = useTranslation();
	const dialogRef = useDialogFocus<HTMLDivElement>();
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.isComposing) return;
			event.preventDefault();
			event.stopPropagation();
			onClose();
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () => window.removeEventListener("keydown", onKeyDown, true);
	}, [onClose]);

	const assetById = useMemo(() => new Map(assets.map((asset) => [asset.id, asset])), [assets]);
	const currentNodes = useMemo(
		() => nodes.filter((node) => branches.current.has(node.id)),
		[branches, nodes],
	);
	const otherNodes = useMemo(
		() => nodes.filter((node) => branches.other.has(node.id)),
		[branches, nodes],
	);

	const renderNode = (node: ContentNode) => {
		const assetId =
			node.data.assetId ?? node.data.assetIds?.find((candidate) => assetById.has(candidate));
		const asset = assetId ? assetById.get(assetId) : undefined;
		const previewUrl = assetId ? (assetPreviewUrls.get(assetId) ?? asset?.previewUrl) : undefined;
		const label = node.name?.trim() || t(`node.kind.${node.kind}`);
		const snippet = node.data.prompt?.trim() || node.data.outputText?.trim() || "";
		const showVisual = Boolean(previewUrl && asset?.kind !== "audio") && VISUAL_KINDS.has(node.kind);
		return (
			<li
				key={node.id}
				className="otv-branch-compare-card"
				data-testid={`branch-compare-node-${node.id}`}
				data-branch-node-id={node.id}
			>
				<div className="otv-branch-compare-thumb">
					{showVisual && asset?.kind === "video" ? (
						<video src={previewUrl} muted playsInline preload="metadata" aria-hidden="true" />
					) : showVisual && previewUrl ? (
						<img src={previewUrl} alt="" aria-hidden="true" />
					) : (
						<NodeKindIcon kind={node.kind} className="size-5" />
					)}
				</div>
				<div className="otv-branch-compare-info">
					<span className="otv-branch-compare-name" title={label}>
						{label}
					</span>
					<span className="otv-branch-compare-meta">
						{t(`node.kind.${node.kind}`)} · {t(`node.status.${node.status}`)}
					</span>
					{snippet && !showVisual ? (
						<span className="otv-branch-compare-snippet" title={snippet}>
							{snippet}
						</span>
					) : null}
				</div>
				<button
					type="button"
					className="otv-subbar-btn otv-branch-compare-locate"
					data-testid={`branch-compare-locate-${node.id}`}
					onClick={() => onLocateNode(node.id)}
				>
					{t("canvas.branchCompare.locate")}
				</button>
			</li>
		);
	};

	const dialog = (
		<div
			className="otv-branch-compare-backdrop"
			data-testid="branch-compare-dialog"
			onClick={(event) => {
				if (event.target === event.currentTarget) onClose();
			}}
		>
			<div
				ref={dialogRef}
				role="dialog"
				aria-modal="true"
				aria-label={t("canvas.branchCompare.title")}
				className="otv-branch-compare-shell"
			>
				<header className="otv-branch-compare-head">
					<div className="otv-branch-compare-title-group">
						<span className="icon-[lucide--git-branch] block size-4 shrink-0" aria-hidden="true" />
						<div>
							<h2 className="otv-branch-compare-title">{t("canvas.branchCompare.title")}</h2>
							<p className="otv-branch-compare-subtitle">
								{t("canvas.branchCompare.subtitle", {
									current: currentNodes.length,
									other: otherNodes.length,
								})}
							</p>
						</div>
					</div>
					<button
						type="button"
						className="otv-rail-icon-btn"
						aria-label={t("canvas.branchCompare.close")}
						title={t("canvas.branchCompare.close")}
						data-testid="branch-compare-close"
						onClick={onClose}
					>
						<span className="icon-[lucide--x] block size-4" aria-hidden="true" />
					</button>
				</header>
				<div className="otv-branch-compare-columns">
					<section className="otv-branch-compare-col" data-testid="branch-compare-current">
						<header className="otv-branch-compare-col-head">
							<span className="otv-branch-compare-badge otv-branch-compare-badge-current">
								{t("canvas.branchCompare.current")}
							</span>
							<span className="otv-branch-compare-count">{currentNodes.length}</span>
						</header>
						{currentNodes.length === 0 ? (
							<p className="otv-drawer-empty">{t("canvas.branchCompare.emptyCurrent")}</p>
						) : (
							<ul className="otv-branch-compare-list">{currentNodes.map(renderNode)}</ul>
						)}
					</section>
					<section className="otv-branch-compare-col" data-testid="branch-compare-other">
						<header className="otv-branch-compare-col-head">
							<span className="otv-branch-compare-badge">{t("canvas.branchCompare.other")}</span>
							<span className="otv-branch-compare-count">{otherNodes.length}</span>
						</header>
						{otherNodes.length === 0 ? (
							<p className="otv-drawer-empty">{t("canvas.branchCompare.emptyOther")}</p>
						) : (
							<ul className="otv-branch-compare-list">{otherNodes.map(renderNode)}</ul>
						)}
					</section>
				</div>
			</div>
		</div>
	);
	const target = getPluginPortalTarget();
	return target ? createPortal(dialog, target) : dialog;
}
