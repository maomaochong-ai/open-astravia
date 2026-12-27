import {
	BaseEdge,
	EdgeLabelRenderer,
	Position,
	getBezierPath,
	type EdgeProps,
	useInternalNode,
} from "@xyflow/react";
import { useState } from "react";
import type { ContentNodePortChannel } from "../node/ContentNodeHandle";

export interface ContentSemanticEdgeData extends Record<string, unknown> {
	channel?: ContentNodePortChannel;
	semanticLabel?: string;
	flowing?: boolean;
	onDelete?: (edgeId: string) => void;
}

interface HandleBox {
	x: number;
	y: number;
	width: number;
	height: number;
}

interface NodeDimensions {
	width?: number;
	height?: number;
}

interface EdgeAnchorGeometry {
	cardSource: { x: number; y: number };
	handleSource: { x: number; y: number };
	bezierSource: { x: number; y: number };
	bezierTarget: { x: number; y: number };
	handleTarget: { x: number; y: number };
	cardTarget: { x: number; y: number };
}

const DEFAULT_HANDLE_SIZE = 16;
const DEFAULT_HANDLE_OUTSET = 13;

function anchorToHandleCenter(
	x: number,
	y: number,
	position: Position,
	halfWidth: number,
	halfHeight: number,
): { x: number; y: number } {
	switch (position) {
		case Position.Right:
			return { x: x - halfWidth, y };
		case Position.Left:
			return { x: x + halfWidth, y };
		case Position.Bottom:
			return { x, y: y - halfHeight };
		case Position.Top:
			return { x, y: y + halfHeight };
		default:
			return { x, y };
	}
}

function getCardBorderPoint(
	handleCenter: { x: number; y: number },
	position: Position,
	handle?: HandleBox,
	nodeSize?: NodeDimensions,
): { x: number; y: number } {
	switch (position) {
		case Position.Right: {
			const outset =
				handle && nodeSize?.width
					? Math.max(0, handle.x + handle.width / 2 - nodeSize.width)
					: DEFAULT_HANDLE_OUTSET;
			return { x: handleCenter.x - outset, y: handleCenter.y };
		}
		case Position.Left: {
			const outset = handle ? Math.max(0, -(handle.x + handle.width / 2)) : DEFAULT_HANDLE_OUTSET;
			return { x: handleCenter.x + outset, y: handleCenter.y };
		}
		case Position.Bottom: {
			const outset =
				handle && nodeSize?.height
					? Math.max(0, handle.y + handle.height / 2 - nodeSize.height)
					: DEFAULT_HANDLE_OUTSET;
			return { x: handleCenter.x, y: handleCenter.y - outset };
		}
		case Position.Top: {
			const outset = handle ? Math.max(0, -(handle.y + handle.height / 2)) : DEFAULT_HANDLE_OUTSET;
			return { x: handleCenter.x, y: handleCenter.y + outset };
		}
		default:
			return handleCenter;
	}
}

/** Edge leaves/enters the card border with short stems. */
export function computeContentEdgeAnchors(params: {
	sourceX: number;
	sourceY: number;
	sourcePosition: Position;
	targetX: number;
	targetY: number;
	targetPosition: Position;
	srcHandle?: HandleBox;
	srcNodeSize?: NodeDimensions;
	tgtHandle?: HandleBox;
	tgtNodeSize?: NodeDimensions;
}): EdgeAnchorGeometry {
	const {
		sourceX,
		sourceY,
		sourcePosition,
		targetX,
		targetY,
		targetPosition,
		srcHandle,
		srcNodeSize,
		tgtHandle,
		tgtNodeSize,
	} = params;
	const handleSource = anchorToHandleCenter(
		sourceX,
		sourceY,
		sourcePosition,
		(srcHandle?.width ?? DEFAULT_HANDLE_SIZE) / 2,
		(srcHandle?.height ?? DEFAULT_HANDLE_SIZE) / 2,
	);
	const handleTarget = anchorToHandleCenter(
		targetX,
		targetY,
		targetPosition,
		(tgtHandle?.width ?? DEFAULT_HANDLE_SIZE) / 2,
		(tgtHandle?.height ?? DEFAULT_HANDLE_SIZE) / 2,
	);
	const cardSource = getCardBorderPoint(handleSource, sourcePosition, srcHandle, srcNodeSize);
	const cardTarget = getCardBorderPoint(handleTarget, targetPosition, tgtHandle, tgtNodeSize);
	let bezierSource = handleSource;
	let bezierTarget = handleTarget;
	if (
		sourcePosition === Position.Right &&
		targetPosition === Position.Left &&
		cardTarget.x >= cardSource.x &&
		handleSource.x > handleTarget.x
	) {
		const midX = (cardSource.x + cardTarget.x) / 2;
		bezierSource = { x: midX, y: handleSource.y };
		bezierTarget = { x: midX, y: handleTarget.y };
	}
	return { cardSource, handleSource, bezierSource, bezierTarget, handleTarget, cardTarget };
}

export function buildContentEdgePath(
	anchors: EdgeAnchorGeometry,
	sourcePosition: Position,
	targetPosition: Position,
): [path: string, labelX: number, labelY: number] {
	const { cardSource, bezierSource, bezierTarget, cardTarget } = anchors;
	const [bezierPath, labelX, labelY] = getBezierPath({
		sourceX: bezierSource.x,
		sourceY: bezierSource.y,
		sourcePosition,
		targetX: bezierTarget.x,
		targetY: bezierTarget.y,
		targetPosition,
	});
	const curveIdx = bezierPath.indexOf("C");
	const curveCmd = curveIdx >= 0 ? bezierPath.slice(curveIdx) : "";
	const edgePath = curveCmd
		? `M${cardSource.x},${cardSource.y}${
				cardSource.x !== bezierSource.x || cardSource.y !== bezierSource.y
					? ` L${bezierSource.x},${bezierSource.y}`
					: ""
			} ${curveCmd}${
				cardTarget.x !== bezierTarget.x || cardTarget.y !== bezierTarget.y
					? ` L${cardTarget.x},${cardTarget.y}`
					: ""
			}`
		: bezierPath;
	return [edgePath, labelX, labelY];
}

/** Semantic edge: channel-colored stemmed bezier, flow overlay and hover delete pill. */
export function ContentSemanticEdge({
	id,
	source,
	target,
	sourceHandleId,
	targetHandleId,
	sourceX,
	sourceY,
	targetX,
	targetY,
	sourcePosition,
	targetPosition,
	style,
	markerEnd,
	selected,
	animated,
	label,
	data,
}: EdgeProps) {
	const [hovered, setHovered] = useState(false);
	const edgeData = data as ContentSemanticEdgeData | undefined;
	const channel: ContentNodePortChannel = edgeData?.channel ?? "text";
	const showFlow = Boolean(edgeData?.flowing || selected || animated);
	const semanticLabel =
		edgeData?.semanticLabel ?? (typeof label === "string" && label.trim().length > 0 ? label.trim() : undefined);
	const sourceNode = useInternalNode(source);
	const targetNode = useInternalNode(target);
	const srcHandle = sourceNode?.internals.handleBounds?.source?.find((handle) =>
		sourceHandleId ? handle.id === sourceHandleId : true,
	);
	const tgtHandle = targetNode?.internals.handleBounds?.target?.find((handle) =>
		targetHandleId ? handle.id === targetHandleId : true,
	);
	const anchors = computeContentEdgeAnchors({
		sourceX,
		sourceY,
		sourcePosition,
		targetX,
		targetY,
		targetPosition,
		srcHandle,
		srcNodeSize: sourceNode?.measured,
		tgtHandle,
		tgtNodeSize: targetNode?.measured,
	});
	const [edgePath, labelX, labelY] = buildContentEdgePath(anchors, sourcePosition, targetPosition);
	return (
		<>
			<g onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}>
				<BaseEdge
					id={id}
					path={edgePath}
					markerEnd={markerEnd}
					style={style}
					interactionWidth={24}
					className={`cc-semantic-edge-path cc-edge-ch-${channel}`}
				/>
				{showFlow ? (
					<path
						d={edgePath}
						fill="none"
						className={`cc-edge-flow-overlay cc-edge-ch-${channel}`}
						aria-hidden="true"
					/>
				) : null}
			</g>
			{/* Idle unlabeled edges do not need an absolutely positioned pill + button in the DOM:
			    large template graphs carry hundreds of edges and each extra layer costs raster work on
			    every zoom step. The pill mounts when a label exists or the edge is hovered/selected. */}
			{semanticLabel || hovered || selected ? (
				<EdgeLabelRenderer>
					<div
						className={`cc-edge-label-pill nodrag nopan cc-edge-pill-ch-${channel}${selected ? " selected" : ""}${
							hovered ? " hovered" : ""
						}${!semanticLabel ? " cc-edge-pill-empty" : ""}`}
						style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
						onMouseEnter={() => setHovered(true)}
						onMouseLeave={() => setHovered(false)}
					>
						{semanticLabel ? (
							<span className="cc-edge-label-text">
								<span className={`cc-port-dot cc-port-ch-${channel}`} aria-hidden="true" />
								<span>{semanticLabel}</span>
							</span>
						) : null}
						<button
							type="button"
							className="cc-edge-delete-btn"
							aria-label={semanticLabel ? `断开「${semanticLabel}」连线` : "断开连线"}
							title={semanticLabel ? `${semanticLabel} · 断开连线` : "断开连线"}
							onMouseDown={(event) => event.stopPropagation()}
							onClick={(event) => {
								event.stopPropagation();
								edgeData?.onDelete?.(id);
							}}
						>
							<span className="icon-[lucide--x] block size-3" aria-hidden="true" />
						</button>
					</div>
				</EdgeLabelRenderer>
			) : null}
		</>
	);
}
