import { useTranslation } from "@astravia-org/plugin-sdk";
import { useEffect, useMemo } from "react";
import { NodeKindIcon } from "../node/NodeKindIcon";
import type { ContentAsset, ContentNode, ContentNodeKind } from "../project/types";
import type { DirectorBranches } from "./director-branches";
import { PluginPortal } from "./PluginPortal";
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
				className="cc-branch-compare-card"
				data-testid={`branch-compare-node-${node.id}`}
				data-branch-node-id={node.id}
			>
				<div className="cc-branch-compare-thumb">
					{showVisual && asset?.kind === "video" ? (
						<video src={previewUrl} muted playsInline preload="metadata" aria-hidden="true" />
					) : showVisual && previewUrl ? (
						<img src={previewUrl} alt="" aria-hidden="true" />
					) : (
						<NodeKindIcon kind={node.kind} className="size-5" />
					)}
				</div>
				<div className="cc-branch-compare-info">
					<span className="cc-branch-compare-name" title={label}>
						{label}
					</span>
					<span className="cc-branch-compare-meta">
						{t(`node.kind.${node.kind}`)} · {t(`node.status.${node.status}`)}
					</span>
					{snippet && !showVisual ? (
						<span className="cc-branch-compare-snippet" title={snippet}>
							{snippet}
						</span>
					) : null}
				</div>
				<button
					type="button"
					className="cc-subbar-btn cc-branch-compare-locate"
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
			className="cc-branch-compare-backdrop"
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
				className="cc-branch-compare-shell"
			>
				<header className="cc-branch-compare-head">
					<div className="cc-branch-compare-title-group">
						<span className="icon-[lucide--git-branch] block size-4 shrink-0" aria-hidden="true" />
						<div>
							<h2 className="cc-branch-compare-title">{t("canvas.branchCompare.title")}</h2>
							<p className="cc-branch-compare-subtitle">
								{t("canvas.branchCompare.subtitle", {
									current: currentNodes.length,
									other: otherNodes.length,
								})}
							</p>
						</div>
					</div>
					<button
						type="button"
						className="cc-rail-icon-btn"
						aria-label={t("canvas.branchCompare.close")}
						title={t("canvas.branchCompare.close")}
						data-testid="branch-compare-close"
						onClick={onClose}
					>
						<span className="icon-[lucide--x] block size-4" aria-hidden="true" />
					</button>
				</header>
				<div className="cc-branch-compare-columns">
					<section className="cc-branch-compare-col" data-testid="branch-compare-current">
						<header className="cc-branch-compare-col-head">
							<span className="cc-branch-compare-badge cc-branch-compare-badge-current">
								{t("canvas.branchCompare.current")}
							</span>
							<span className="cc-branch-compare-count">{currentNodes.length}</span>
						</header>
						{currentNodes.length === 0 ? (
							<p className="cc-drawer-empty">{t("canvas.branchCompare.emptyCurrent")}</p>
						) : (
							<ul className="cc-branch-compare-list">{currentNodes.map(renderNode)}</ul>
						)}
					</section>
					<section className="cc-branch-compare-col" data-testid="branch-compare-other">
						<header className="cc-branch-compare-col-head">
							<span className="cc-branch-compare-badge">{t("canvas.branchCompare.other")}</span>
							<span className="cc-branch-compare-count">{otherNodes.length}</span>
						</header>
						{otherNodes.length === 0 ? (
							<p className="cc-drawer-empty">{t("canvas.branchCompare.emptyOther")}</p>
						) : (
							<ul className="cc-branch-compare-list">{otherNodes.map(renderNode)}</ul>
						)}
					</section>
				</div>
			</div>
		</div>
	);
	return <PluginPortal>{dialog}</PluginPortal>;
}
