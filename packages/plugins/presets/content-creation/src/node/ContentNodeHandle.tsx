import { Handle, Position } from "@xyflow/react";
import { type MouseEvent as ReactMouseEvent, memo, useCallback, useRef } from "react";
import { useTranslation } from "@astravia-org/plugin-sdk";
import {
	CONTENT_FLOW_LEFT_ACTION_HANDLE_ID,
	CONTENT_FLOW_RIGHT_ACTION_HANDLE_ID,
	CONTENT_FLOW_SOURCE_HANDLE_ID,
	CONTENT_FLOW_TARGET_HANDLE_ID,
} from "../canvas/flow-handles";
import { getContentNodeDefinition, type ContentPortDataType } from "./definitions";

export type ContentNodePortChannel = "text" | "image" | "video" | "audio";
export type ContentNodePortCompat = "compatible" | "incompatible" | null;

export function getContentNodePortChannelFromDataType(dataType: ContentPortDataType | undefined): ContentNodePortChannel {
	if (dataType === "image" || dataType === "media") return "image";
	if (dataType === "video") return "video";
	if (dataType === "audio") return "audio";
	return "text";
}

export function getContentNodePortChannel(kind: string, side: "left" | "right" = "right"): ContentNodePortChannel {
	const definition = getContentNodeDefinition(kind as Parameters<typeof getContentNodeDefinition>[0]);
	const ports = side === "left" ? definition.inputs : definition.outputs;
	const port = ports[0] ?? definition.outputs[0] ?? definition.inputs[0];
	if (port) return getContentNodePortChannelFromDataType(port.dataType);
	if (kind === "audio-generator") return "audio";
	if (kind === "image-generator" || kind === "asset") return "image";
	if (kind === "video-generator" || kind === "editor" || kind === "stage3d") return "video";
	return "text";
}

interface ContentNodeHandleProps {
	label: string;
	side: "left" | "right";
	type: "source" | "target";
	active: boolean;
	selected: boolean;
	channel?: ContentNodePortChannel;
	compat?: ContentNodePortCompat;
	pending?: boolean;
	/** Opens the upstream quick-connect menu when the action handle is clicked (not dragged). */
	onActionClick?: (point: { x: number; y: number }) => void;
}

/** Upstream magnetic pull distance bounds (NodeFrame updateMagneticHandle). */
const MAGNET_TARGET_MIN = 10;
const MAGNET_TARGET_MAX = 52;

export const ContentNodeHandle = memo(function ContentNodeHandle({
	label,
	side,
	type,
	active,
	selected,
	channel = "text",
	compat = null,
	pending = false,
	onActionClick,
}: ContentNodeHandleProps) {
	const { t } = useTranslation();
	const isLeft = side === "left";
	const position = isLeft ? Position.Left : Position.Right;
	const tooltip = label || t("node.handle.tooltip");
	const handleRef = useRef<HTMLDivElement | null>(null);
	const zoneRef = useRef<HTMLDivElement | null>(null);

	const updateMagnetic = useCallback(
		(clientX: number, clientY: number) => {
			const handleEl = handleRef.current;
			const nodeEl = handleEl?.closest(".otv-node") as HTMLElement | null;
			if (!handleEl || !nodeEl) return;
			const rect = nodeEl.getBoundingClientRect();
			const nodeW = nodeEl.offsetWidth;
			const nodeH = nodeEl.offsetHeight;
			if (!nodeW || !nodeH || !rect.width || !rect.height) return;
			const zoom = rect.height / nodeH;
			const localX = (clientX - rect.left) / zoom;
			const localY = (clientY - rect.top) / zoom;
			const restX = isLeft ? -13 : nodeW + 13;
			const targetX = isLeft
				? Math.min(-MAGNET_TARGET_MIN, Math.max(-MAGNET_TARGET_MAX, localX))
				: Math.max(nodeW + MAGNET_TARGET_MIN, Math.min(nodeW + MAGNET_TARGET_MAX, localX));
			const minY = Math.min(16, nodeH / 2);
			const maxY = Math.max(minY, nodeH - 16);
			const targetY = Math.min(maxY, Math.max(minY, localY));
			const dx = targetX - restX;
			const dy = targetY - nodeH / 2;
			handleEl.style.setProperty("--otv-mag-x", `${dx.toFixed(1)}px`);
			handleEl.style.setProperty("--otv-mag-y", `${dy.toFixed(1)}px`);
			handleEl.dataset.magnetic = "true";
		},
		[isLeft],
	);

	const resetMagnetic = useCallback(() => {
		const handleEl = handleRef.current;
		if (!handleEl) return;
		delete handleEl.dataset.magnetic;
		handleEl.style.setProperty("--otv-mag-x", "0px");
		handleEl.style.setProperty("--otv-mag-y", "0px");
	}, []);

	const handleLeave = useCallback(
		(event: ReactMouseEvent) => {
			const related = event.relatedTarget as Node | null;
			if (related && (zoneRef.current?.contains(related) || handleRef.current?.contains(related))) return;
			resetMagnetic();
		},
		[resetMagnetic],
	);

	const onZoneMove = (event: ReactMouseEvent) => updateMagnetic(event.clientX, event.clientY);

	return (
		<>
			<Handle
				type={isLeft ? "target" : "source"}
				id={isLeft ? CONTENT_FLOW_TARGET_HANDLE_ID : CONTENT_FLOW_SOURCE_HANDLE_ID}
				position={position}
				isConnectable={false}
				aria-hidden
				className={`content-creation-edge-anchor !h-px !w-px !min-w-0 !border-0 !bg-transparent !opacity-0 !shadow-none ${
					isLeft ? "content-creation-edge-anchor-left" : "content-creation-edge-anchor-right"
				}`}
			/>
			<div
				ref={zoneRef}
				className={`otv-handle-zone nodrag ${isLeft ? "otv-handle-zone-left" : "otv-handle-zone-right"}`}
				aria-hidden="true"
				onMouseMove={onZoneMove}
				onMouseDown={onZoneMove}
				onMouseLeave={handleLeave}
			/>
			<Handle
				ref={handleRef}
				type={type}
				id={isLeft ? CONTENT_FLOW_LEFT_ACTION_HANDLE_ID : CONTENT_FLOW_RIGHT_ACTION_HANDLE_ID}
				position={position}
				title={tooltip}
				aria-label={label}
				data-active={active || selected ? "true" : undefined}
				className={`content-creation-node-action-handle otv-handle otv-handle-port otv-port-ch-${channel} ${
					isLeft
						? "otv-handle-left content-creation-node-action-handle-left"
						: "otv-handle-right content-creation-node-action-handle-right"
				}${compat ? ` ${compat}` : ""}${pending ? " otv-handle-pending" : ""}`}
				onMouseMove={onZoneMove}
				onMouseLeave={handleLeave}
				onClick={(event) => {
					if (!onActionClick) return;
					event.stopPropagation();
					const rect = event.currentTarget.getBoundingClientRect();
					onActionClick({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
				}}
			>
				<span aria-hidden="true">+</span>
				<span className="otv-handle-tooltip" role="tooltip">
					{tooltip}
				</span>
			</Handle>
		</>
	);
});
