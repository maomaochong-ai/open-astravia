import type { CSSProperties } from "react";

export type FlowDockPlacement = "bottom" | "top";
export type FlowDockPopoverDirection = "up" | "down";

export interface FlowDockAnchorNode {
	position: { x: number; y: number };
	width: number;
	height: number;
}

export interface FlowDockAnchorInput {
	node: FlowDockAnchorNode;
	viewport: { x: number; y: number; zoom: number };
	stage: { width: number; height: number };
	kind: string;
}

export interface FlowDockAnchor {
	placement: FlowDockPlacement;
	popoverDirection: FlowDockPopoverDirection;
	style: CSSProperties;
}

const DEFAULT_DOCK_HEIGHT = 200;

/** Rough dock height per node kind, mirroring upstream `estimateDockHeight`. */
export function estimateFlowDockHeight(kind: string): number {
	if (kind === "editor" || kind === "stage3d") return 96;
	if (kind === "script") return 210;
	if (kind === "director") return DEFAULT_DOCK_HEIGHT;
	return DEFAULT_DOCK_HEIGHT;
}

/**
 * Port of upstream CanvasWorkspace `dockAnchor`: prefer below the selected card,
 * flip above when the card sits near the bottom edge, clamp horizontally to the stage.
 * `panUp` / `fitBottom` viewport nudges are intentionally not part of the pure result.
 */
export function computeFlowDockAnchor({ node, viewport, stage, kind }: FlowDockAnchorInput): FlowDockAnchor {
	const { width: stageW, height: stageH } = stage;
	const fallback: FlowDockAnchor = {
		placement: "bottom",
		popoverDirection: "up",
		style: {},
	};
	if (!stageW || !stageH) return fallback;

	const nodeWidth = node.width;
	const nodeHeight = node.height;
	const nodeCenterX = node.position.x * viewport.zoom + viewport.x + (nodeWidth / 2) * viewport.zoom;
	const nodeTopY = node.position.y * viewport.zoom + viewport.y;
	const nodeBottomY = nodeTopY + nodeHeight * viewport.zoom;

	const dockHalfW = Math.min(370, (stageW - 32) / 2);
	const clampedLeft = Math.min(Math.max(nodeCenterX, dockHalfW + 16), stageW - dockHalfW - 16);

	const isStage3D = kind === "stage3d";
	const bottomSafeEdge = Math.floor(stageH - 60);
	const estimatedDockH = Math.min(estimateFlowDockHeight(kind), Math.max(40, bottomSafeEdge - 100));
	const gap = 8;
	// Leave clearance above the node for the eyebrow title and the floating toolbar.
	const topClearance = Math.round(30 * viewport.zoom) + 56;
	const belowTop = Math.max(16, Math.ceil(nodeBottomY + gap));
	const roomBelow = bottomSafeEdge - belowTop;
	const spaceAbove = nodeTopY - topClearance - 12;
	const compactHeight = Math.min(isStage3D ? 96 : 200, estimatedDockH);
	const flipAbove = spaceAbove >= estimatedDockH && roomBelow < estimatedDockH;

	if (flipAbove || (roomBelow < compactHeight && spaceAbove >= compactHeight)) {
		const clampedTop = Math.min(nodeTopY - topClearance, bottomSafeEdge);
		const dockTopEdge = clampedTop - estimatedDockH;
		const spaceBelowDock = stageH - clampedTop - 16;
		const spaceAboveDock = dockTopEdge - 12;
		const popoverDirection: FlowDockPopoverDirection =
			spaceBelowDock >= 240 || spaceBelowDock >= spaceAboveDock ? "down" : "up";
		const availablePopoverSpace = popoverDirection === "down" ? spaceBelowDock : spaceAboveDock;
		const popoverMaxHeight = Math.max(148, Math.min(280, Math.floor(availablePopoverSpace - 14)));
		return {
			placement: "top",
			popoverDirection,
			style: {
				left: `${Math.round(clampedLeft)}px`,
				top: `${Math.round(clampedTop)}px`,
				bottom: "auto",
				transform: "translate(-50%, -100%)",
				...(cssVars({
					"--otv-dock-max-h": `${Math.floor(clampedTop - 8)}px`,
					"--otv-dock-popover-max-h": `${popoverMaxHeight}px`,
				}) as CSSProperties),
			},
		};
	}

	// If even a compact dock won't fit below, use the wider side of the card (upstream side fallback).
	if (roomBelow < compactHeight) {
		const right = nodeCenterX <= stageW / 2;
		const halfCard = (nodeWidth * viewport.zoom) / 2;
		const sideSpace = (right ? stageW - nodeCenterX : nodeCenterX) - halfCard;
		const width = Math.min(540, stageW - 24, Math.floor(sideSpace - 36));
		if (width >= (isStage3D ? 156 : 220)) {
			return {
				placement: "bottom",
				popoverDirection: "down",
				style: {
					left: right ? stageW - width - 12 : 12,
					top: 16,
					bottom: "auto",
					width,
					transform: "none",
					...(cssVars({ "--otv-dock-max-h": `${Math.max(0, bottomSafeEdge - 16)}px` }) as CSSProperties),
				},
			};
		}
	}

	const clampedTop = belowTop + Math.min(6, Math.max(0, roomBelow - estimatedDockH));
	const spaceAboveDock = clampedTop - 12;
	const spaceBelowDock = stageH - (clampedTop + estimatedDockH) - 16;
	const popoverDirection: FlowDockPopoverDirection =
		spaceAboveDock >= 240 || spaceAboveDock >= spaceBelowDock ? "up" : "down";
	const availablePopoverSpace = popoverDirection === "up" ? spaceAboveDock : spaceBelowDock;
	const popoverMaxHeight = Math.max(148, Math.min(280, Math.floor(availablePopoverSpace - 14)));
	return {
		placement: "bottom",
		popoverDirection,
		style: {
			left: `${Math.round(clampedLeft)}px`,
			top: `${Math.round(clampedTop)}px`,
			bottom: "auto",
			transform: "translateX(-50%)",
			...(cssVars({
				"--otv-dock-max-h": `${Math.max(0, bottomSafeEdge - clampedTop)}px`,
				"--otv-dock-popover-max-h": `${popoverMaxHeight}px`,
			}) as CSSProperties),
		},
	};
}

function cssVars(vars: Record<string, string>): Record<string, string> {
	return { ...vars };
}
