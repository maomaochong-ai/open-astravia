import { Position, getBezierPath, type ConnectionLineComponentProps } from "@xyflow/react";

/** Port of upstream `FlowingConnectionLine`: handle-aligned bezier plus flowing overlay. */
export function ContentFlowingConnectionLine({
	fromX,
	fromY,
	fromPosition,
	toX,
	toY,
	toPosition,
	fromNode,
	fromHandle,
	connectionLineStyle,
}: ConnectionLineComponentProps) {
	const posAbsX = fromNode?.internals?.positionAbsolute?.x;
	const nodeW = fromNode?.measured?.width ?? fromNode?.width;
	const sourceX =
		fromPosition === Position.Right
			? typeof posAbsX === "number" && typeof nodeW === "number" && nodeW > 0
				? posAbsX + nodeW
				: fromX - (fromHandle?.width ?? 26) / 2 - 13
			: fromPosition === Position.Left
				? typeof posAbsX === "number"
					? posAbsX
					: fromX + (fromHandle?.width ?? 26) / 2 + 13
				: fromX;
	const [path] = getBezierPath({
		sourceX,
		sourceY: fromY,
		sourcePosition: fromPosition,
		targetX: toX,
		targetY: toY,
		targetPosition: toPosition,
	});
	const isReverse = fromHandle?.type === "target";
	return (
		<g className="otv-connection-line-group">
			<path d={path} fill="none" className="react-flow__connection-path" style={connectionLineStyle} />
			<path
				d={path}
				fill="none"
				className={`otv-connection-flow-overlay${isReverse ? " is-reverse" : ""}`}
			/>
		</g>
	);
}
