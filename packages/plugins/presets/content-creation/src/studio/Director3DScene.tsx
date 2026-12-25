import type { RefObject } from "react";
import type { StageActor, StageCamera, StageProp, StageState } from "./Director3DWorkbench";

interface StageScene3DProps {
	readonly svgRef: RefObject<SVGSVGElement | null>;
	readonly stage: StageState;
	readonly viewMode: "director" | "camera";
	readonly activeCamera?: StageCamera;
	readonly previewCamera?: StageCamera;
	readonly frame: { x: number; y: number; width: number; height: number };
	readonly onSelectActor: (id: string) => void;
	readonly onSelectProp: (id: string) => void;
	readonly onSelectCamera: (id: string) => void;
}

interface Vec3 {
	x: number;
	y: number;
	z: number;
}

interface ScreenPoint {
	x: number;
	y: number;
}

const VIEW_WIDTH = 1000;
const VIEW_HEIGHT = 600;

function actorWorld(actor: StageActor): Vec3 {
	return { x: (actor.x - 50) / 10, y: 0, z: (50 - actor.y) / 10 };
}

function propWorld(prop: StageProp): Vec3 {
	return { x: (prop.x - 50) / 10, y: 0, z: (50 - prop.y) / 10 };
}

function cameraWorld(camera: StageCamera): Vec3 {
	return { x: (camera.x - 50) / 10, y: camera.height, z: (50 - camera.y) / 10 };
}

function isoProject(point: Vec3): ScreenPoint {
	const originX = VIEW_WIDTH / 2;
	const originY = VIEW_HEIGHT * 0.58;
	return {
		x: originX + point.x * 66 - point.z * 36,
		y: originY + point.x * 17 + point.z * 29 - point.y * 48,
	};
}

function perspectiveProject(point: Vec3, camera: StageCamera): ScreenPoint | null {
	const cam = cameraWorld(camera);
	const yaw = (camera.yaw * Math.PI) / 180;
	const forwardX = Math.sin(yaw);
	const forwardZ = Math.cos(yaw);
	const rightX = Math.cos(yaw);
	const rightZ = -Math.sin(yaw);
	const dx = point.x - cam.x;
	const dz = point.z - cam.z;
	const depth = dx * forwardX + dz * forwardZ;
	if (depth <= 0.12) return null;
	const side = dx * rightX + dz * rightZ;
	const vertical = point.y - cam.y;
	const focalPx = 430 * (camera.focal / 35);
	return {
		x: VIEW_WIDTH / 2 + (side * focalPx) / depth,
		y: VIEW_HEIGHT / 2 + 70 - (vertical * focalPx) / depth,
	};
}

function projectPoint(point: Vec3, viewMode: "director" | "camera", camera?: StageCamera): ScreenPoint | null {
	if (viewMode === "camera" && camera) return perspectiveProject(point, camera);
	return isoProject(point);
}

function line(
	viewMode: "director" | "camera",
	camera: StageCamera | undefined,
	from: Vec3,
	to: Vec3,
): { a: ScreenPoint; b: ScreenPoint } | null {
	const a = projectPoint(from, viewMode, camera);
	const b = projectPoint(to, viewMode, camera);
	if (!a || !b) return null;
	return { a, b };
}

function actorPosePoints(actor: StageActor) {
	const yaw = ((actor.yaw + (actor.pose === "turn" ? (actor.headTurn ?? 0) : 0)) * Math.PI) / 180;
	const forward = { x: Math.sin(yaw), z: Math.cos(yaw) };
	const right = { x: Math.cos(yaw), z: -Math.sin(yaw) };
	const base = actorWorld(actor);
	const s = actor.scale;
	const lean = ((actor.lean ?? 0) * Math.PI) / 180;
	const leanOffset = Math.sin(lean) * 0.2 * s;
	const body = (up: number, side = 0, forwardOffset = 0): Vec3 => ({
		x: base.x + right.x * side * s + forward.x * forwardOffset * s + leanOffset,
		y: up * s,
		z: base.z + right.z * side * s + forward.z * forwardOffset * s + leanOffset,
	});
	const armRaise = actor.armRaise ?? 0;
	const hipY = actor.pose === "sitting" ? 0.48 : actor.pose === "running" ? 0.84 : 0.95;
	const shoulderY = actor.pose === "sitting" ? 1.02 : 1.42;
	const headY = actor.pose === "sitting" ? 1.18 : 1.68;
	const legForward = actor.pose === "running" ? 0.3 : actor.pose === "sitting" ? 0.34 : 0;
	const armHand = (side: number): Vec3 => {
		if (actor.pose === "pointing" && side > 0) return body(1.38 + armRaise * 0.08, side * 0.15, 0.42);
		if (actor.pose === "reaching") return body(1.32 + armRaise * 0.12, side * 0.16, 0.4);
		if (actor.pose === "guard") return body(1.2 + armRaise * 0.1, side * 0.16, 0.18);
		if (actor.pose === "embracing") return body(1.25 + armRaise * 0.08, side * 0.08, 0.3);
		if (actor.pose === "running") return body(1.16 + armRaise * 0.2, side * 0.28, side > 0 ? 0.24 : -0.24);
		return body(0.86 + armRaise * 0.42, side * 0.32, side * 0.04);
	};
	return {
		base,
		hip: body(hipY),
		shoulder: body(shoulderY),
		head: body(headY),
		leftHand: armHand(-1),
		rightHand: armHand(1),
		leftFoot: body(0.06, -0.16, legForward),
		rightFoot: body(0.06, 0.16, -legForward * 0.8),
		facing: { x: base.x + forward.x * 0.45, y: 0.04, z: base.z + forward.z * 0.45 },
	};
}

function PropShape({
	prop,
	viewMode,
	camera,
	onSelect,
}: {
	prop: StageProp;
	viewMode: "director" | "camera";
	camera?: StageCamera;
	onSelect: () => void;
}) {
	const center = propWorld(prop);
	const scale = prop.scale;
	const dimensions =
		prop.kind === "wall"
			? { w: 3.2, d: 0.2, h: 2.4 }
			: prop.kind === "table"
				? { w: 1.8, d: 0.9, h: 0.78 }
				: prop.kind === "pillar"
					? { w: 0.35, d: 0.35, h: 2.8 }
					: prop.kind === "door"
						? { w: 1, d: 0.18, h: 2.1 }
						: { w: 0.9, d: 0.9, h: prop.kind === "light" ? 1.4 : 0.9 };
	const w = dimensions.w * scale;
	const d = dimensions.d * scale;
	const h = dimensions.h * scale;
	const x0 = center.x - w / 2;
	const x1 = center.x + w / 2;
	const z0 = center.z - d / 2;
	const z1 = center.z + d / 2;
	const corners: Vec3[] = [
		{ x: x0, y: 0, z: z0 },
		{ x: x1, y: 0, z: z0 },
		{ x: x1, y: 0, z: z1 },
		{ x: x0, y: 0, z: z1 },
		{ x: x0, y: h, z: z0 },
		{ x: x1, y: h, z: z0 },
		{ x: x1, y: h, z: z1 },
		{ x: x0, y: h, z: z1 },
	];
	if (prop.kind === "sphere" || prop.kind === "light") {
		const point = projectPoint({ x: center.x, y: h / 2, z: center.z }, viewMode, camera);
		if (!point) return null;
		const radius = Math.max(8, 26 * scale * (viewMode === "camera" && camera ? 35 / camera.focal : 1));
		return (
			<g onClick={onSelect} className="cursor-pointer">
				<circle cx={point.x} cy={point.y} r={radius} fill={prop.color} fillOpacity={prop.kind === "light" ? 0.9 : 0.68} stroke="rgba(255,255,255,0.55)" strokeWidth="1.5" />
				<text x={point.x} y={point.y + radius + 12} fill="rgba(255,255,255,0.72)" fontSize="10" textAnchor="middle">
					{prop.name}
				</text>
			</g>
		);
	}
	const projected = corners.map((corner) => projectPoint(corner, viewMode, camera));
	if (projected.some((point) => point === null)) return null;
	const points = projected as ScreenPoint[];
	const topFace = [points[4]!, points[5]!, points[6]!, points[7]!];
	const frontFace = [points[0]!, points[1]!, points[5]!, points[4]!];
	const sideFace = [points[1]!, points[2]!, points[6]!, points[5]!];
	const edges: [number, number][] = [
		[0, 1], [1, 2], [2, 3], [3, 0],
		[4, 5], [5, 6], [6, 7], [7, 4],
		[0, 4], [1, 5], [2, 6], [3, 7],
	];
	const label = projectPoint({ x: center.x, y: h + 0.12, z: center.z }, viewMode, camera);
	return (
		<g onClick={onSelect} className="cursor-pointer">
			<polygon points={frontFace.map((point) => `${point.x},${point.y}`).join(" ")} fill={prop.color} fillOpacity="0.34" />
			<polygon points={sideFace.map((point) => `${point.x},${point.y}`).join(" ")} fill={prop.color} fillOpacity="0.22" />
			<polygon points={topFace.map((point) => `${point.x},${point.y}`).join(" ")} fill={prop.color} fillOpacity="0.46" />
			{edges.map(([from, to]) => (
				<line
					key={`${from}-${to}`}
					x1={points[from]!.x}
					y1={points[from]!.y}
					x2={points[to]!.x}
					y2={points[to]!.y}
					stroke="rgba(255,255,255,0.42)"
					strokeWidth="1.2"
				/>
			))}
			{label ? (
				<text x={label.x} y={label.y} fill="rgba(255,255,255,0.72)" fontSize="10" textAnchor="middle">
					{prop.name}
				</text>
			) : null}
		</g>
	);
}

function ActorFigure({
	actor,
	viewMode,
	camera,
	selected,
	onSelect,
}: {
	actor: StageActor;
	viewMode: "director" | "camera";
	camera?: StageCamera;
	selected: boolean;
	onSelect: () => void;
}) {
	const pose = actorPosePoints(actor);
	const segments: [Vec3, Vec3][] = [
		[pose.hip, pose.shoulder],
		[pose.shoulder, pose.head],
		[pose.shoulder, pose.leftHand],
		[pose.shoulder, pose.rightHand],
		[pose.hip, pose.leftFoot],
		[pose.hip, pose.rightFoot],
	];
	const facing = line(viewMode, camera, pose.base, pose.facing);
	const headPoint = projectPoint(pose.head, viewMode, camera);
	const projectSegment = (segment: [Vec3, Vec3]) => line(viewMode, camera, segment[0], segment[1]);
	const projected = segments.map(projectSegment);
	const scaleFactor = viewMode === "camera" && camera ? Math.max(0.35, 35 / camera.focal) : 1;
	if (!headPoint) return null;
	return (
		<g onClick={onSelect} className="cursor-pointer">
			{facing ? (
				<line
					x1={facing.a.x}
					y1={facing.a.y}
					x2={facing.b.x}
					y2={facing.b.y}
					stroke={actor.color}
					strokeWidth="2.5"
					strokeDasharray="4 3"
				/>
			) : null}
			{projected.map((segment, index) =>
				segment ? (
					<line
						key={index}
						x1={segment.a.x}
						y1={segment.a.y}
						x2={segment.b.x}
						y2={segment.b.y}
						stroke={actor.color}
						strokeWidth={(selected ? 5 : 4) * Math.min(1, scaleFactor * 1.2)}
						strokeLinecap="round"
					/>
				) : null,
			)}
			<circle
				cx={headPoint.x}
				cy={headPoint.y}
				r={(selected ? 10 : 8.5) * actor.scale * Math.min(1.15, scaleFactor * 1.4)}
				fill={actor.color}
				stroke={selected ? "white" : "rgba(255,255,255,0.7)"}
				strokeWidth={selected ? 2.5 : 1.5}
			/>
			<text
				x={headPoint.x}
				y={headPoint.y + 9.5 * actor.scale * Math.min(1.4, scaleFactor * 1.8)}
				fill="rgba(255,255,255,0.82)"
				fontSize="10"
				textAnchor="middle"
			>
				{actor.name}
			</text>
		</g>
	);
}

export function StageScene3D({
	svgRef,
	stage,
	viewMode,
	activeCamera,
	previewCamera,
	frame,
	onSelectActor,
	onSelectProp,
	onSelectCamera,
}: StageScene3DProps) {
	const projectionCamera = viewMode === "camera" ? previewCamera ?? activeCamera : undefined;
	const backgroundId = `d3d-bg-${stage.lightMood}`;
	const gridLines: { a: ScreenPoint; b: ScreenPoint }[] = [];
	if (stage.showGrid) {
		for (let index = -6; index <= 6; index += 1) {
			const horizontal = line(viewMode, projectionCamera, { x: index, y: 0, z: -6 }, { x: index, y: 0, z: 6 });
			if (horizontal) gridLines.push(horizontal);
			const vertical = line(viewMode, projectionCamera, { x: -6, y: 0, z: index }, { x: 6, y: 0, z: index });
			if (vertical) gridLines.push(vertical);
		}
	}
	const keyLightX = Math.cos((stage.keyLightAngle * Math.PI) / 180) * 340;
	const keyLightY = Math.sin((stage.keyLightAngle * Math.PI) / 180) * 220;
	let cameraMarkers: { camera: StageCamera; point: ScreenPoint }[] = [];
	if (viewMode === "director") {
		cameraMarkers = stage.cameras.flatMap((camera) => {
			const point = isoProject({ ...cameraWorld(camera), y: 0.2 });
			return [{ camera, point }];
		});
	}
	return (
		<svg ref={svgRef} className="relative h-full w-full" viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`} preserveAspectRatio="xMidYMid meet">
			<defs>
				<linearGradient id={backgroundId} x1="0" y1="0" x2="1" y2="1">
					<stop offset="0%" stopColor={stage.lightMood === "neon" ? "#1e1b4b" : stage.lightMood === "golden" ? "#3b1d0a" : "#111827"} />
					<stop offset="100%" stopColor={stage.lightMood === "neon" ? "#831843" : stage.lightMood === "golden" ? "#78350f" : "#0b1120"} />
				</linearGradient>
				<radialGradient id={`${backgroundId}-light`} cx="50%" cy="45%" r="65%">
					<stop offset="0%" stopColor="rgba(255,255,255,0.18)" />
					<stop offset="100%" stopColor="rgba(255,255,255,0)" />
				</radialGradient>
				<clipPath id="d3d-camera-clip">
					<rect x={frame.x} y={frame.y} width={frame.width} height={frame.height} rx="8" />
				</clipPath>
			</defs>
			<rect width={VIEW_WIDTH} height={VIEW_HEIGHT} fill={`url(#${backgroundId})`} />
			<rect width={VIEW_WIDTH} height={VIEW_HEIGHT} fill={`url(#${backgroundId}-light)`} opacity={Math.min(1.6, stage.ambientIntensity * 0.65 + 0.35)} />
			<circle cx={VIEW_WIDTH / 2 + keyLightX} cy={VIEW_HEIGHT / 2 - keyLightY} r="230" fill="rgba(255,240,200,0.14)" />
			<g clipPath={viewMode === "camera" ? "url(#d3d-camera-clip)" : undefined}>
				{gridLines.map((gridLine, index) => (
					<line
						key={`grid-${index}`}
						x1={gridLine.a.x}
						y1={gridLine.a.y}
						x2={gridLine.b.x}
						y2={gridLine.b.y}
						stroke="rgba(148,163,184,0.22)"
						strokeWidth="1"
					/>
				))}
				{[...stage.props]
					.filter((prop) => prop.visible)
					.sort((left, right) => left.y - right.y)
					.map((prop) => (
						<PropShape
							key={prop.id}
							prop={prop}
							viewMode={viewMode}
							camera={projectionCamera}
							onSelect={() => onSelectProp(prop.id)}
						/>
					))}
				{[...stage.actors]
					.filter((actor) => actor.visible)
					.sort((left, right) => left.y - right.y)
					.map((actor) => (
						<ActorFigure
							key={actor.id}
							actor={actor}
							viewMode={viewMode}
							camera={projectionCamera}
							selected={false}
							onSelect={() => onSelectActor(actor.id)}
						/>
					))}
				{viewMode === "director"
					? cameraMarkers.map(({ camera, point }) => (
							<g
								key={camera.id}
								onClick={() => onSelectCamera(camera.id)}
								className="cursor-pointer"
							>
								<rect
									x={point.x - 12}
									y={point.y - 8}
									width="24"
									height="14"
									rx="4"
									fill={camera.id === activeCamera?.id ? "rgba(250,204,21,0.85)" : "rgba(15,23,42,0.8)"}
									stroke={camera.id === activeCamera?.id ? "#fde047" : "rgba(255,255,255,0.55)"}
									strokeWidth="1.5"
								/>
								<text x={point.x} y={point.y + 2} fontSize="8" textAnchor="middle" fill={camera.id === activeCamera?.id ? "#111827" : "white"}>
									CAM
								</text>
								<text x={point.x} y={point.y + 26} fontSize="9" textAnchor="middle" fill="rgba(255,255,255,0.7)">
									{camera.label}
								</text>
								<line
									x1={point.x}
									y1={point.y - 8}
									x2={point.x + Math.sin((camera.yaw * Math.PI) / 180) * 26}
									y2={point.y - 8 + Math.cos((camera.yaw * Math.PI) / 180) * 22}
									stroke="rgba(250,204,21,0.8)"
									strokeWidth="2"
								/>
							</g>
						))
					: null}
				<rect
					x={frame.x}
					y={frame.y}
					width={frame.width}
					height={frame.height}
					fill="none"
					stroke={viewMode === "camera" ? "rgba(250,204,21,0.75)" : "rgba(250,204,21,0.5)"}
					strokeWidth="2"
					strokeDasharray={viewMode === "camera" ? undefined : "8 6"}
					rx="8"
				/>
				<text x={frame.x + 8} y={frame.y + 18} fill="rgba(250,204,21,0.9)" fontSize="11">
					{(projectionCamera ?? activeCamera)?.label ?? "Camera"} · {(projectionCamera ?? activeCamera)?.focal ?? 35}mm
				</text>
				{stage.showThirds ? (
					<g stroke="rgba(255,255,255,0.25)" strokeWidth="1">
						<line x1={frame.x + frame.width / 3} y1={frame.y} x2={frame.x + frame.width / 3} y2={frame.y + frame.height} />
						<line x1={frame.x + (frame.width * 2) / 3} y1={frame.y} x2={frame.x + (frame.width * 2) / 3} y2={frame.y + frame.height} />
						<line x1={frame.x} y1={frame.y + frame.height / 3} x2={frame.x + frame.width} y2={frame.y + frame.height / 3} />
						<line x1={frame.x} y1={frame.y + (frame.height * 2) / 3} x2={frame.x + frame.width} y2={frame.y + (frame.height * 2) / 3} />
					</g>
				) : null}
			</g>
			{viewMode === "camera" ? (
				<path
					d={`M0 0H${VIEW_WIDTH}V${VIEW_HEIGHT}H0Z M${frame.x} ${frame.y}H${frame.x + frame.width}V${frame.y + frame.height}H${frame.x}Z`}
					fill="rgba(3,7,18,0.58)"
					fillRule="evenodd"
				/>
			) : null}
		</svg>
	);
}
