import { useTranslation } from "@astravia-org/plugin-sdk";
import { useEffect, useRef, useState } from "react";
import {
	Director3DViewport3D,
	type Director3DViewportHandle,
	type Imported3DModel,
} from "./Director3DViewport3D";
import {
	buildModelingModel,
	composeQuadView,
	exportModelingGlb,
	parseModelingDocument,
	renderModelingViews,
	type ModelingView,
} from "./modeling-engine";
import { deserializeStageModelAssets, serializeStageModelAssets } from "./stage-model-assets";

type ViewMode = "director" | "camera";
type LeftTab = "scene" | "actors" | "cameras" | "props" | "light" | "snapshots";
type LightMood = "day" | "night" | "neon" | "golden" | "overcast";

export interface StageActor {
	readonly id: string;
	readonly name: string;
	readonly x: number;
	readonly y: number;
	readonly yaw: number;
	readonly scale: number;
	readonly color: string;
	readonly pose: string;
	readonly visible: boolean;
	readonly headTurn?: number;
	readonly armRaise?: number;
	readonly lean?: number;
}

export interface StageProp {
	readonly id: string;
	readonly name: string;
	readonly kind: "box" | "sphere" | "wall" | "table" | "door" | "pillar" | "light" | "model";
	readonly x: number;
	readonly y: number;
	readonly scale: number;
	readonly color: string;
	readonly visible: boolean;
}

export interface StageCamera {
	readonly id: string;
	readonly label: string;
	readonly x: number;
	readonly y: number;
	readonly height: number;
	readonly yaw: number;
	readonly focal: number;
	readonly aspect: "16:9" | "9:16" | "1:1";
}

export interface StageState {
	readonly actors: readonly StageActor[];
	readonly props: readonly StageProp[];
	readonly cameras: readonly StageCamera[];
	readonly activeCameraId: string;
	readonly startCameraId: string;
	readonly endCameraId: string;
	readonly lightMood: LightMood;
	readonly keyLightAngle: number;
	readonly ambientIntensity: number;
	readonly showGrid: boolean;
	readonly showThirds: boolean;
	readonly backdropName?: string;
	readonly presetId?: string;
}

interface Snapshot {
	readonly id: string;
	readonly label: string;
	readonly prompt: string;
	readonly imageUrl?: string;
}

interface ScenePreset {
	readonly id: string;
	readonly nameKey: string;
	readonly promptKey: string;
	readonly mood: LightMood;
	readonly actors: readonly Omit<StageActor, "id" | "visible">[];
	readonly props: readonly Omit<StageProp, "id" | "visible">[];
	readonly cameras: readonly Omit<StageCamera, "id">[];
}

const ACTOR_COLORS = ["#38bdf8", "#f472b6", "#34d399", "#fb923c", "#a78bfa", "#facc15"];
const PROP_COLORS = ["#94a3b8", "#64748b", "#cbd5e1", "#f59e0b", "#22d3ee"];
const FOCAL_PRESETS = [24, 35, 50, 85, 135];
const POSE_PRESETS = ["standing", "pointing", "sitting", "running", "reaching", "guard", "embracing", "turn"];
const LIGHT_MOODS: readonly LightMood[] = ["day", "night", "neon", "golden", "overcast"];
const PROP_KINDS: readonly StageProp["kind"][] = ["box", "sphere", "wall", "table", "door", "pillar", "light"];

const MOOD_BACKGROUNDS: Readonly<Record<LightMood, string>> = {
	day: "linear-gradient(160deg,#0f172a,#1d4ed8 48%,#7dd3fc)",
	night: "linear-gradient(160deg,#050816,#111827 52%,#312e81)",
	neon: "linear-gradient(160deg,#0f172a,#7e22ce 45%,#ec4899)",
	golden: "linear-gradient(160deg,#1c1917,#b45309 52%,#fde68a)",
	overcast: "linear-gradient(160deg,#111827,#475569 55%,#cbd5e1)",
};

const SCENE_PRESETS: readonly ScenePreset[] = [
	{
		id: "neon-street",
		nameKey: "studio.d3d.preset.neonStreet",
		promptKey: "studio.d3d.preset.neonStreetPrompt",
		mood: "neon",
		actors: [
			{ name: "角色 A", x: 38, y: 42, yaw: 20, scale: 1, color: "#38bdf8", pose: "standing" },
			{ name: "角色 B", x: 60, y: 46, yaw: 200, scale: 1, color: "#f472b6", pose: "standing" },
		],
		props: [
			{ name: "霓虹招牌", kind: "box", x: 76, y: 26, scale: 1.4, color: "#94a3b8" },
			{ name: "街道路灯", kind: "pillar", x: 18, y: 36, scale: 1.2, color: "#64748b" },
		],
		cameras: [
			{ label: "Cam 1 低仰拍", x: 50, y: 78, height: 0.55, yaw: 0, focal: 24, aspect: "16:9" },
			{ label: "Cam 2 过肩", x: 28, y: 58, height: 1.65, yaw: 35, focal: 50, aspect: "16:9" },
			{ label: "Cam 3 近景", x: 50, y: 34, height: 1.5, yaw: 180, focal: 85, aspect: "9:16" },
		],
	},
	{
		id: "ancient-pavilion",
		nameKey: "studio.d3d.preset.pavilion",
		promptKey: "studio.d3d.preset.pavilionPrompt",
		mood: "golden",
		actors: [
			{ name: "角色 A", x: 42, y: 40, yaw: 30, scale: 1, color: "#34d399", pose: "sitting" },
			{ name: "角色 B", x: 58, y: 44, yaw: 210, scale: 1, color: "#fb923c", pose: "standing" },
			{ name: "角色 C", x: 50, y: 28, yaw: 180, scale: 0.95, color: "#a78bfa", pose: "guard" },
		],
		props: [
			{ name: "亭柱", kind: "pillar", x: 25, y: 34, scale: 1.6, color: "#64748b" },
			{ name: "桌案", kind: "table", x: 50, y: 48, scale: 1.1, color: "#94a3b8" },
			{ name: "灯笼", kind: "light", x: 72, y: 28, scale: 0.8, color: "#f59e0b" },
		],
		cameras: [
			{ label: "Cam 1 全景", x: 50, y: 82, height: 2.4, yaw: 0, focal: 35, aspect: "16:9" },
			{ label: "Cam 2 过肩", x: 30, y: 58, height: 1.65, yaw: 30, focal: 50, aspect: "16:9" },
		],
	},
	{
		id: "interior-dialogue",
		nameKey: "studio.d3d.preset.interior",
		promptKey: "studio.d3d.preset.interiorPrompt",
		mood: "day",
		actors: [
			{ name: "角色 A", x: 34, y: 44, yaw: 90, scale: 1, color: "#60a5fa", pose: "standing" },
			{ name: "角色 B", x: 63, y: 44, yaw: 270, scale: 1, color: "#f87171", pose: "pointing" },
		],
		props: [
			{ name: "会议桌", kind: "table", x: 50, y: 46, scale: 1.4, color: "#94a3b8" },
			{ name: "窗户", kind: "wall", x: 50, y: 20, scale: 1.8, color: "#cbd5e1" },
		],
		cameras: [
			{ label: "Cam 1 双人中景", x: 50, y: 76, height: 1.5, yaw: 0, focal: 50, aspect: "16:9" },
			{ label: "Cam 2 近景", x: 42, y: 50, height: 1.5, yaw: 12, focal: 85, aspect: "9:16" },
		],
	},
];

function makeId(prefix: string): string {
	return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

function isStageRecord(value: unknown): value is Record<string, unknown> {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function stageNumber(value: unknown, fallback: number): number {
	return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

interface StageSnapshotCode {
	readonly actors?: StageActor[];
	readonly props?: StageProp[];
	readonly cameras?: StageCamera[];
	readonly lightMood?: LightMood;
	readonly keyLightAngle?: number;
	readonly ambientIntensity?: number;
}

/** Parse the stage snapshot exported by buildModelingCode (actors/props/cameras/lighting) with validation. */
function stageSnapshotFromCode(value: unknown): StageSnapshotCode | null {
	if (!isStageRecord(value)) return null;
	const hasActors = Array.isArray(value.actors);
	const hasProps = Array.isArray(value.props);
	const hasCameras = Array.isArray(value.cameras);
	if (!hasActors && !hasProps && !hasCameras) return null;
	const actors = hasActors
		? (value.actors as unknown[]).filter(isStageRecord).map((raw, index): StageActor => ({
				id: typeof raw.id === "string" && raw.id ? raw.id : makeId("actor"),
				name: typeof raw.name === "string" && raw.name ? raw.name : `Actor ${index + 1}`,
				x: stageNumber(raw.x, 50),
				y: stageNumber(raw.y, 42),
				yaw: stageNumber(raw.yaw, 0),
				scale: stageNumber(raw.scale, 1),
				color: typeof raw.color === "string" && raw.color ? raw.color : ACTOR_COLORS[index % ACTOR_COLORS.length]!,
				pose:
					typeof raw.pose === "string" && (POSE_PRESETS as readonly string[]).includes(raw.pose)
						? raw.pose
						: "standing",
				visible: raw.visible !== false,
			}))
		: undefined;
	const props = hasProps
		? (value.props as unknown[]).filter(isStageRecord).map((raw, index): StageProp => ({
				id: typeof raw.id === "string" && raw.id ? raw.id : makeId("prop"),
				name: typeof raw.name === "string" && raw.name ? raw.name : `Prop ${index + 1}`,
				kind: (PROP_KINDS as readonly string[]).includes(String(raw.kind)) ? (raw.kind as StageProp["kind"]) : "box",
				x: stageNumber(raw.x, 50),
				y: stageNumber(raw.y, 34),
				scale: stageNumber(raw.scale, 1),
				color: typeof raw.color === "string" && raw.color ? raw.color : PROP_COLORS[index % PROP_COLORS.length]!,
				visible: raw.visible !== false,
			}))
		: undefined;
	const cameras = hasCameras
		? (value.cameras as unknown[]).filter(isStageRecord).map((raw, index): StageCamera => ({
				id: typeof raw.id === "string" && raw.id ? raw.id : makeId("camera"),
				label: typeof raw.label === "string" && raw.label ? raw.label : `Cam ${index + 1}`,
				x: stageNumber(raw.x, 50),
				y: stageNumber(raw.y, 80),
				height: stageNumber(raw.height, 1.6),
				yaw: stageNumber(raw.yaw, 0),
				focal: stageNumber(raw.focal, 35),
				aspect: raw.aspect === "9:16" || raw.aspect === "1:1" ? raw.aspect : "16:9",
			}))
		: undefined;
	const lighting = isStageRecord(value.lighting) ? value.lighting : value;
	const mood = lighting.lightMood ?? lighting.mood;
	const lightMood =
		typeof mood === "string" && (LIGHT_MOODS as readonly string[]).includes(mood) ? (mood as LightMood) : undefined;
	return {
		...(actors ? { actors } : {}),
		...(props ? { props } : {}),
		...(cameras ? { cameras } : {}),
		...(lightMood ? { lightMood } : {}),
		...(typeof lighting.keyLightAngle === "number" && Number.isFinite(lighting.keyLightAngle)
			? { keyLightAngle: lighting.keyLightAngle }
			: {}),
		...(typeof lighting.ambientIntensity === "number" && Number.isFinite(lighting.ambientIntensity)
			? { ambientIntensity: lighting.ambientIntensity }
			: {}),
	};
}

function stageFromPreset(preset: ScenePreset): StageState {
	const actors = preset.actors.map((actor) => ({ ...actor, id: makeId("actor"), visible: true }));
	const props = preset.props.map((prop) => ({ ...prop, id: makeId("prop"), visible: true }));
	const cameras = preset.cameras.map((camera) => ({ ...camera, id: makeId("camera") }));
	return {
		actors,
		props,
		cameras,
		activeCameraId: cameras[0]?.id ?? "",
		startCameraId: cameras[0]?.id ?? "",
		endCameraId: cameras[cameras.length - 1]?.id ?? "",
		lightMood: preset.mood,
		presetId: preset.id,
		keyLightAngle: 42,
		ambientIntensity: 1,
		showGrid: true,
		showThirds: false,
	};
}

function aspectValue(aspect: StageCamera["aspect"]): number {
	return aspect === "16:9" ? 16 / 9 : aspect === "9:16" ? 9 / 16 : 1;
}

function cameraFrame(camera: StageCamera | undefined): { x: number; y: number; width: number; height: number } {
	const base = 480 / Math.max(0.1, (camera?.focal ?? 35) / 35);
	const ratio = aspectValue(camera?.aspect ?? "16:9");
	const width = ratio >= 1 ? base : base * ratio;
	const height = ratio >= 1 ? base / ratio : base;
	const cx = (camera?.x ?? 50) * 10;
	const cy = (camera?.y ?? 50) * 6;
	return {
		x: Math.max(0, Math.min(1000 - width, cx - width / 2)),
		y: Math.max(0, Math.min(600 - height, cy - height / 2)),
		width,
		height,
	};
}

function stageFromNodeData(data: unknown): StageState | null {
	if (!data || typeof data !== "object") return null;
	const record = data as Record<string, unknown>;
	if (!Array.isArray(record.actors) || !Array.isArray(record.props) || !Array.isArray(record.cameras)) return null;
	const cameras = record.cameras as StageCamera[];
	if (cameras.length === 0) return null;
	return {
		actors: record.actors as StageActor[],
		props: record.props as StageProp[],
		cameras,
		activeCameraId: typeof record.activeCameraId === "string" ? record.activeCameraId : cameras[0]!.id,
		startCameraId: typeof record.startCameraId === "string" ? record.startCameraId : cameras[0]!.id,
		endCameraId: typeof record.endCameraId === "string" ? record.endCameraId : cameras.at(-1)!.id,
		lightMood: (LIGHT_MOODS.includes(record.lightMood as LightMood) ? record.lightMood : "neon") as LightMood,
		keyLightAngle: typeof record.keyLightAngle === "number" ? record.keyLightAngle : 42,
		ambientIntensity: typeof record.ambientIntensity === "number" ? record.ambientIntensity : 1,
		showGrid: record.showGrid !== false,
		showThirds: record.showThirds === true,
		...(typeof record.backdropName === "string" ? { backdropName: record.backdropName } : {}),
		...(typeof record.presetId === "string" ? { presetId: record.presetId } : {}),
	};
}

function stagePayload(stage: StageState, modelAssets: Readonly<Record<string, Imported3DModel>>, prompt: string) {
	const encoded = serializeStageModelAssets(modelAssets);
	return {
		prompt,
		...(stage.presetId ? { presetId: stage.presetId } : {}),
		lightMood: stage.lightMood,
		keyLightAngle: stage.keyLightAngle,
		ambientIntensity: stage.ambientIntensity,
		showGrid: stage.showGrid,
		showThirds: stage.showThirds,
		...(stage.backdropName ? { backdropName: stage.backdropName } : {}),
		activeCameraId: stage.activeCameraId,
		startCameraId: stage.startCameraId,
		endCameraId: stage.endCameraId,
		actors: stage.actors,
		props: stage.props,
		cameras: stage.cameras,
		...(Object.keys(encoded).length > 0 ? { modelAssets: encoded } : {}),
	};
}

function readInitialModelAssets(data: unknown): Record<string, Imported3DModel> {
	if (!data || typeof data !== "object") return {};
	return deserializeStageModelAssets((data as { modelAssets?: unknown }).modelAssets);
}

function parseStageSnapshotCode(raw: string): StageSnapshotCode | null {
	const jsonStart = raw.indexOf("{");
	const jsonEnd = raw.lastIndexOf("}");
	if (jsonStart < 0 || jsonEnd <= jsonStart) return null;
	try {
		return stageSnapshotFromCode(JSON.parse(raw.slice(jsonStart, jsonEnd + 1)));
	} catch {
		return null;
	}
}

interface ModelingBuildResult {
	readonly name: string;
	readonly glb: ArrayBuffer;
	readonly stats: { readonly meshes: number; readonly triangles: number };
	readonly views: Partial<Record<ModelingView, string>>;
	readonly quad?: string;
}

const MODELING_PRESETS = [
	{
		id: "lamp",
		labelKey: "studio.d3d.modelPreset.lamp",
		hintKey: "studio.d3d.modelPreset.lampHint",
		code: `// Modeling code: meters, Y up. Any edit rebuilds real meshes and a GLB model.
export default {
  name: "street-lamp",
  parts: [
    { type: "box", size: [0.7, 0.18, 0.7], at: [0, 0.09, 0], color: "#475569", metalness: 0.6, roughness: 0.4 },
    { type: "cylinder", radius: 0.09, height: 2.5, at: [0, 1.4, 0], segs: 18, color: "#334155", metalness: 0.8, roughness: 0.35 },
    { type: "box", size: [1.1, 0.12, 0.12], at: [0.45, 2.7, 0], color: "#334155", metalness: 0.8, roughness: 0.35 },
    { type: "sphere", radius: 0.24, at: [0.95, 2.62, 0], color: "#fde68a", emissive: "#fbbf24", emissiveIntensity: 2.2, roughness: 0.2 },
    { type: "torus", radius: 0.34, tube: 0.045, at: [0.95, 2.62, 0], rot: [90, 0, 0], color: "#1e293b", metalness: 0.7 },
  ],
};`,
	},
	{
		id: "pavilion",
		labelKey: "studio.d3d.modelPreset.pavilion",
		hintKey: "studio.d3d.modelPreset.pavilionHint",
		code: `export default {
  name: "pavilion",
  parts: [
    { type: "box", size: [4.4, 0.24, 4.4], at: [0, 0.12, 0], color: "#cbd5e1", roughness: 0.8 },
    { type: "cylinder", radius: 0.16, height: 2.6, at: [-1.7, 1.5, -1.7], segs: 16, color: "#94a3b8" },
    { type: "cylinder", radius: 0.16, height: 2.6, at: [1.7, 1.5, -1.7], segs: 16, color: "#94a3b8" },
    { type: "cylinder", radius: 0.16, height: 2.6, at: [-1.7, 1.5, 1.7], segs: 16, color: "#94a3b8" },
    { type: "cylinder", radius: 0.16, height: 2.6, at: [1.7, 1.5, 1.7], segs: 16, color: "#94a3b8" },
    { type: "box", size: [3.9, 0.16, 3.9], at: [0, 2.86, 0], color: "#64748b" },
    { type: "cone", radius: 3.1, height: 1.5, at: [0, 3.7, 0], segs: 6, color: "#b45309", roughness: 0.65 },
    { type: "sphere", radius: 0.22, at: [0, 4.6, 0], color: "#fbbf24", emissive: "#f59e0b", emissiveIntensity: 2 },
  ],
};`,
	},
	{
		id: "room",
		labelKey: "studio.d3d.modelPreset.room",
		hintKey: "studio.d3d.modelPreset.roomHint",
		code: `export default {
  name: "interior-room",
  parts: [
    { type: "box", size: [6, 0.12, 4.6], at: [0, 0.06, 0], color: "#cbd5e1", roughness: 0.9 },
    { type: "box", size: [6, 2.8, 0.15], at: [0, 1.46, -2.3], color: "#94a3b8", roughness: 0.85 },
    { type: "box", size: [0.15, 2.8, 4.6], at: [-2.92, 1.46, 0], color: "#94a3b8", roughness: 0.85 },
    { type: "box", size: [0.15, 2.8, 4.6], at: [2.92, 1.46, 0], color: "#94a3b8", roughness: 0.85 },
    { type: "box", size: [1.8, 0.1, 0.9], at: [0, 0.85, -0.4], color: "#64748b" },
    { type: "cylinder", radius: 0.07, height: 0.75, at: [-0.75, 0.45, -0.4], color: "#334155", metalness: 0.7 },
    { type: "cylinder", radius: 0.07, height: 0.75, at: [0.75, 0.45, -0.4], color: "#334155", metalness: 0.7 },
    { type: "box", size: [1.2, 0.7, 0.08], at: [0.6, 1.5, -2.18], color: "#7dd3fc", opacity: 0.45, roughness: 0.15 },
    { type: "sphere", radius: 0.16, at: [0, 2.6, 0], color: "#fef3c7", emissive: "#fde68a", emissiveIntensity: 2.6 },
  ],
};`,
	},
	{
		id: "pedestal",
		labelKey: "studio.d3d.modelPreset.pedestal",
		hintKey: "studio.d3d.modelPreset.pedestalHint",
		code: `export default {
  name: "artifact-pedestal",
  parts: [
    { type: "box", size: [1.8, 0.22, 1.8], at: [0, 0.11, 0], color: "#334155", metalness: 0.4 },
    { type: "box", size: [1.35, 0.28, 1.35], at: [0, 0.36, 0], color: "#475569", metalness: 0.5 },
    { type: "cylinder", radius: 0.55, height: 0.8, at: [0, 0.9, 0], segs: 32, color: "#64748b", metalness: 0.55 },
    { type: "pipe", outerRadius: 0.62, innerRadius: 0.52, height: 0.14, at: [0, 1.34, 0], segs: 32, color: "#f59e0b", metalness: 0.85, roughness: 0.25 },
    { type: "sphere", radius: 0.28, at: [0, 1.75, 0], color: "#7dd3fc", emissive: "#38bdf8", emissiveIntensity: 2.4 },
    { type: "torus", radius: 0.44, tube: 0.03, at: [0, 1.75, 0], rot: [90, 0, 0], color: "#e2e8f0", metalness: 0.9, roughness: 0.15 },
  ],
};`,
	},
] as const;

export function Director3DWorkbench({
	onClose,
	onApplyPrompt,
	initialStageData,
	sourceNodeId,
	initialTab = "scene",
	initialModelCodeOpen = false,
	autoSyncCameras = false,
	onSyncCameras,
}: {
	onClose: () => void;
	onApplyPrompt: (name: string, prompt: string, imageDataUrl?: string, stageData?: unknown, sourceNodeId?: string) => void;
	autoSyncCameras?: boolean;
	onSyncCameras?: (captures: { label: string; prompt: string; imageDataUrl: string }[], stageData: unknown) => Promise<string[] | number | void>;
	initialStageData?: unknown;
	sourceNodeId?: string;
	initialTab?: "scene" | "actors" | "cameras" | "props" | "light" | "snapshots";
	initialModelCodeOpen?: boolean;
}) {
	const { t } = useTranslation();
	const [stage, setStage] = useState<StageState>(() => stageFromNodeData(initialStageData) ?? stageFromPreset(SCENE_PRESETS[0]!));
	const [history, setHistory] = useState<{ past: StageState[]; future: StageState[] }>({ past: [], future: [] });
	const [leftTab, setLeftTab] = useState<LeftTab>(initialTab);
	const [viewMode, setViewMode] = useState<ViewMode>("director");
	const [selectedActorId, setSelectedActorId] = useState<string | null>(stage.actors[0]?.id ?? null);
	const [selectedPropId, setSelectedPropId] = useState<string | null>(null);
	const [selectedCameraId, setSelectedCameraId] = useState<string | null>(stage.activeCameraId);
	const [search, setSearch] = useState("");
	const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
	const [message, setMessage] = useState<string | null>(null);
	const [previewing, setPreviewing] = useState(false);
	const [previewProgress, setPreviewProgress] = useState(0);
	const [backdropUrl, setBackdropUrl] = useState<string | null>(null);
	const [transformMode, setTransformMode] = useState<"translate" | "rotate" | "scale">("translate");
	const [modelCode, setModelCode] = useState<string | null>(() => (initialModelCodeOpen ? MODELING_PRESETS[0]!.code : null));
	const [modelCodeOpen, setModelCodeOpen] = useState(initialModelCodeOpen);
	const [modelingBusy, setModelingBusy] = useState(false);
	const [modelingError, setModelingError] = useState<string | null>(null);
	const [modelingResult, setModelingResult] = useState<ModelingBuildResult | null>(null);
	const [promptDraft, setPromptDraft] = useState<string | null>(null);
	const [modelCodeBusy, setModelCodeBusy] = useState(false);
	const autoSyncDoneRef = useRef(false);
	const [recordingVideo, setRecordingVideo] = useState(false);
	const [modelAssets, setModelAssets] = useState<Record<string, Imported3DModel>>(() =>
		readInitialModelAssets(initialStageData),
	);
	const viewportRef = useRef<Director3DViewportHandle>(null);
	const modelInputRef = useRef<HTMLInputElement>(null);
	const backdropInputRef = useRef<HTMLInputElement>(null);

	const activeCamera = stage.cameras.find((camera) => camera.id === stage.activeCameraId) ?? stage.cameras[0];
	const startCamera = stage.cameras.find((camera) => camera.id === stage.startCameraId) ?? stage.cameras[0];
	const endCamera = stage.cameras.find((camera) => camera.id === stage.endCameraId) ?? stage.cameras.at(-1);
	const selectedActor = stage.actors.find((actor) => actor.id === selectedActorId) ?? null;
	const selectedProp = stage.props.find((prop) => prop.id === selectedPropId) ?? null;
	const selectedCamera = stage.cameras.find((camera) => camera.id === selectedCameraId) ?? activeCamera ?? null;

	const updateStage = (updater: (current: StageState) => StageState) => {
		const next = updater(stage);
		setHistory((current) => ({ past: [...current.past.slice(-24), stage], future: [] }));
		setStage(next);
	};
	const undo = () => {
		if (history.past.length === 0) return;
		const previous = history.past[history.past.length - 1]!;
		setHistory({ past: history.past.slice(0, -1), future: [stage, ...history.future].slice(0, 25) });
		setStage(previous);
	};
	const redo = () => {
		if (history.future.length === 0) return;
		const next = history.future[0]!;
		setHistory({ past: [...history.past, stage].slice(-25), future: history.future.slice(1) });
		setStage(next);
	};

	const buildModelingResult = async (rawCode: string): Promise<ModelingBuildResult> => {
		const doc = parseModelingDocument(rawCode);
		const built = buildModelingModel(doc);
		const glb = await exportModelingGlb(built.object);
		const views = renderModelingViews(built.object);
		const quad = await composeQuadView(views);
		return { name: doc.name, glb, stats: built.stats, views, ...(quad ? { quad } : {}) };
	};

	const previewModelingCode = async (): Promise<void> => {
		const raw = (modelCode ?? "").trim();
		if (!raw) {
			setModelingError(t("studio.d3d.scultaInvalid"));
			return;
		}
		if (modelingBusy) return;
		setModelingBusy(true);
		setModelingError(null);
		try {
			const result = await buildModelingResult(raw);
			setModelingResult(result);
			setMessage(t("studio.d3d.scultaBuilt", { meshes: result.stats.meshes, triangles: result.stats.triangles }));
		} catch (error) {
			setModelingResult(null);
			setModelingError(
				`${t("studio.d3d.scultaBuildFailed")}${error instanceof Error && error.message ? `: ${error.message}` : ""}`,
			);
		} finally {
			setModelingBusy(false);
		}
	};

	const applyModelingCode = async (): Promise<void> => {
		const raw = (modelCode ?? "").trim();
		if (!raw) {
			setModelingError(t("studio.d3d.scultaInvalid"));
			return;
		}
		if (modelingBusy) return;
		let docError: unknown = null;
		try {
			parseModelingDocument(raw);
		} catch (error) {
			docError = error;
		}
		if (docError) {
			// Legacy stage-snapshot code (actors/props/cameras) still applies to the current scene.
			const snapshot = parseStageSnapshotCode(raw);
			if (snapshot) {
				updateStage((current) => {
					const nextCameras = snapshot.cameras ?? current.cameras;
					const cameraIds = new Set(nextCameras.map((camera) => camera.id));
					const fallbackCameraId = nextCameras[0]?.id ?? current.activeCameraId;
					return {
						...current,
						...(snapshot.actors ? { actors: snapshot.actors } : {}),
						...(snapshot.props ? { props: snapshot.props } : {}),
						...(snapshot.cameras ? { cameras: snapshot.cameras } : {}),
						...(snapshot.lightMood ? { lightMood: snapshot.lightMood } : {}),
						...(snapshot.keyLightAngle !== undefined ? { keyLightAngle: snapshot.keyLightAngle } : {}),
						...(snapshot.ambientIntensity !== undefined ? { ambientIntensity: snapshot.ambientIntensity } : {}),
						activeCameraId: cameraIds.has(current.activeCameraId) ? current.activeCameraId : fallbackCameraId,
						startCameraId: cameraIds.has(current.startCameraId) ? current.startCameraId : fallbackCameraId,
						endCameraId: cameraIds.has(current.endCameraId)
							? current.endCameraId
							: (nextCameras.at(-1)?.id ?? fallbackCameraId),
					};
				});
				setSelectedActorId(snapshot.actors?.[0]?.id ?? null);
				setSelectedPropId(null);
				setSelectedCameraId(snapshot.cameras?.[0]?.id ?? activeCamera?.id ?? null);
				setModelCodeOpen(false);
				setModelingError(null);
				setMessage(t("studio.d3d.scultaApplied"));
				return;
			}
			setModelingError(
				`${t("studio.d3d.scultaInvalid")}${docError instanceof Error && docError.message ? `: ${docError.message}` : ""}`,
			);
			return;
		}
		setModelingBusy(true);
		setModelingError(null);
		try {
			const result = await buildModelingResult(raw);
			setModelingResult(result);
			const propId = makeId("prop");
			const nextProp: StageProp = {
				id: propId,
				name: result.name,
				kind: "model",
				x: Math.min(86, Math.max(14, 50 + (stage.props.length % 3) * 8 - 8)),
				y: 36 + (stage.props.length % 3) * 7,
				scale: 2,
				color: PROP_COLORS[stage.props.length % PROP_COLORS.length]!,
				visible: true,
			};
			setModelAssets((current) => ({
				...current,
				[propId]: { name: `${result.name}.glb`, format: "glb", data: result.glb },
			}));
			updateStage((current) => ({ ...current, props: [...current.props, nextProp] }));
			setSelectedPropId(propId);
			setModelCodeOpen(false);
			setMessage(t("studio.d3d.scultaApplied"));
		} catch (error) {
			setModelingError(
				`${t("studio.d3d.scultaBuildFailed")}${error instanceof Error && error.message ? `: ${error.message}` : ""}`,
			);
		} finally {
			setModelingBusy(false);
		}
	};

	const downloadModelGlb = async (): Promise<void> => {
		if (modelingBusy) return;
		setModelingBusy(true);
		setModelingError(null);
		try {
			let result = modelingResult;
			if (!result) {
				result = await buildModelingResult((modelCode ?? "").trim());
				setModelingResult(result);
			}
			const url = URL.createObjectURL(new Blob([result.glb], { type: "model/gltf-binary" }));
			const anchor = document.createElement("a");
			anchor.href = url;
			anchor.download = `${result.name.replace(/[^a-zA-Z0-9_-]+/g, "-") || "model"}.glb`;
			anchor.click();
			setTimeout(() => URL.revokeObjectURL(url), 1000);
			setMessage(t("studio.d3d.scultaDownloaded"));
		} catch (error) {
			setModelingError(
				`${t("studio.d3d.scultaBuildFailed")}${error instanceof Error && error.message ? `: ${error.message}` : ""}`,
			);
		} finally {
			setModelingBusy(false);
		}
	};

	const addModelingViewsToCanvas = async (): Promise<void> => {
		if (!modelingResult || !onSyncCameras || modelingBusy) return;
		const images: { label: string; imageDataUrl: string }[] = modelingResult.quad
			? [{ label: `${modelingResult.name} · ${t("studio.d3d.scultaViews")}`, imageDataUrl: modelingResult.quad }]
			: (Object.entries(modelingResult.views) as Array<[string, string | undefined]>)
					.filter((entry): entry is [string, string] => Boolean(entry[1]))
					.map(([view, url]) => ({ label: `${modelingResult.name} · ${view}`, imageDataUrl: url }));
		if (images.length === 0) {
			setModelingError(t("studio.d3d.scultaNoPreview"));
			return;
		}
		setModelingBusy(true);
		setModelingError(null);
		try {
			const captures = images.map((image) => ({
				label: image.label,
				prompt: t("studio.d3d.scultaViewPrompt", { name: modelingResult.name, label: image.label }),
				imageDataUrl: image.imageDataUrl,
			}));
			const linked = await onSyncCameras(captures, stagePayload(stage, modelAssets, buildPrompt()));
			if (Array.isArray(linked) && linked.length > 0) {
				setMessage(t("studio.d3d.scultaViewsAdded"));
			} else {
				setModelingError(t("studio.d3d.scultaViewsAddFailed"));
			}
		} catch {
			setModelingError(t("studio.d3d.scultaViewsAddFailed"));
		} finally {
			setModelingBusy(false);
		}
	};

	useEffect(() => {
		if (modelCodeOpen && !modelCode) setModelCode(MODELING_PRESETS[0]!.code);
	}, [modelCodeOpen, modelCode]);

	const recordWhiteModelVideo = async () => {
		if (recordingVideo) return;
		if (!startCamera || !endCamera) {
			setMessage(t("studio.d3d.recordUnsupported"));
			return;
		}
		setRecordingVideo(true);
		try {
			const blob = await viewportRef.current?.recordMove(startCamera, endCamera, 2600);
			if (!blob) {
				setMessage(t("studio.d3d.recordUnsupported"));
				return;
			}
			const isMp4 = blob.type.includes("mp4");
			const url = URL.createObjectURL(blob);
			const anchor = document.createElement("a");
			anchor.href = url;
			anchor.download = `stage3d-${Date.now()}.${isMp4 ? "mp4" : "webm"}`;
			anchor.click();
			setTimeout(() => URL.revokeObjectURL(url), 1000);
			const snapshot: Snapshot = {
				id: makeId("video"),
				label: `${startCamera.label} → ${endCamera.label}`,
				prompt: [buildPrompt(startCamera), `运镜：从 ${startCamera.label} 平滑运动到 ${endCamera.label}，保持主体在画面中的空间关系与视线连续性。`].join("\n"),
			};
			setSnapshots((current) => [snapshot, ...current]);
			setMessage(t("studio.d3d.videoRecorded"));
		} finally {
			setRecordingVideo(false);
		}
	};

	useEffect(() => {
		if (!previewing) return;
		let frameId = 0;
		let start = performance.now();
		const tick = (now: number) => {
			const progress = Math.min(1, (now - start) / 2600);
			setPreviewProgress(progress);
			if (progress >= 1) {
				setPreviewing(false);
				return;
			}
			frameId = requestAnimationFrame(tick);
		};
		frameId = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(frameId);
	}, [previewing]);

	const patchActor = (id: string, patch: Partial<StageActor>) => {
		updateStage((current) => ({
			...current,
			actors: current.actors.map((actor) => (actor.id === id ? { ...actor, ...patch } : actor)),
		}));
	};
	const patchProp = (id: string, patch: Partial<StageProp>) => {
		updateStage((current) => ({
			...current,
			props: current.props.map((prop) => (prop.id === id ? { ...prop, ...patch } : prop)),
		}));
	};
	const patchCamera = (id: string, patch: Partial<StageCamera>) => {
		updateStage((current) => ({
			...current,
			cameras: current.cameras.map((camera) => (camera.id === id ? { ...camera, ...patch } : camera)),
		}));
	};

	const applyPreset = (preset: ScenePreset) => {
		const next = stageFromPreset(preset);
		setStage(next);
		setHistory({ past: [], future: [] });
		setSelectedActorId(next.actors[0]?.id ?? null);
		setSelectedPropId(null);
		setSelectedCameraId(next.activeCameraId);
		setSnapshots([]);
		setModelAssets({});
		setModelingResult(null);
		setMessage(t("studio.d3d.presetApplied", { name: t(preset.nameKey) }));
	};
	const addActor = () => {
		const id = makeId("actor");
		const actor: StageActor = {
			id,
			name: t("studio.d3d.actorLabel", { label: String(stage.actors.length + 1) }),
			x: 50 + (stage.actors.length % 3) * 8 - 8,
			y: 42,
			yaw: 0,
			scale: 1,
			color: ACTOR_COLORS[stage.actors.length % ACTOR_COLORS.length]!,
			pose: "standing",
			visible: true,
		};
		updateStage((current) => ({ ...current, actors: [...current.actors, actor] }));
		setSelectedActorId(id);
	};
	const deleteActor = (id: string) => {
		updateStage((current) => ({ ...current, actors: current.actors.filter((actor) => actor.id !== id) }));
		if (selectedActorId === id) setSelectedActorId(null);
	};
	const addProp = (kind: StageProp["kind"] = "box", name?: string): string => {
		const id = makeId("prop");
		const prop: StageProp = {
			id,
			name: name || t(`studio.d3d.prop.${kind}`),
			kind,
			x: 50 + (stage.props.length % 4) * 7 - 10,
			y: 34 + (stage.props.length % 3) * 8,
			scale: 1,
			color: PROP_COLORS[stage.props.length % PROP_COLORS.length]!,
			visible: true,
		};
		updateStage((current) => ({ ...current, props: [...current.props, prop] }));
		setSelectedPropId(id);
		return id;
	};
	const deleteProp = (id: string) => {
		updateStage((current) => ({ ...current, props: current.props.filter((prop) => prop.id !== id) }));
		setModelAssets((current) => {
			if (!(id in current)) return current;
			const next = { ...current };
			delete next[id];
			return next;
		});
		if (selectedPropId === id) setSelectedPropId(null);
	};
	const addCamera = () => {
		const id = makeId("camera");
		const camera: StageCamera = {
			id,
			label: t("studio.d3d.cameraDefault", { index: stage.cameras.length + 1 }),
			x: 50,
			y: 82,
			height: 1.6,
			yaw: 0,
			focal: 35,
			aspect: "16:9",
		};
		updateStage((current) => ({
			...current,
			cameras: [...current.cameras, camera],
			activeCameraId: id,
			startCameraId: current.startCameraId || id,
			endCameraId: id,
		}));
		setSelectedCameraId(id);
	};
	const deleteCamera = (id: string) => {
		if (stage.cameras.length <= 1) return;
		updateStage((current) => {
			const cameras = current.cameras.filter((camera) => camera.id !== id);
			const fallback = cameras[0]?.id ?? "";
			return {
				...current,
				cameras,
				activeCameraId: current.activeCameraId === id ? fallback : current.activeCameraId,
				startCameraId: current.startCameraId === id ? fallback : current.startCameraId,
				endCameraId: current.endCameraId === id ? (cameras.at(-1)?.id ?? fallback) : current.endCameraId,
			};
		});
		if (selectedCameraId === id) setSelectedCameraId(null);
	};

	const applyFormation = (formation: "ots" | "chase" | "standoff" | "trio") => {
		updateStage((current) => ({
			...current,
			actors: current.actors.map((actor, index) => {
				if (formation === "ots") {
					const positions = [
						{ x: 38, y: 44, yaw: 25 },
						{ x: 62, y: 46, yaw: 205 },
					];
					return { ...actor, ...positions[index % positions.length]! };
				}
				if (formation === "chase") {
					return { ...actor, x: 28 + index * 16, y: 42 + (index % 2) * 10, yaw: 90 };
				}
				if (formation === "standoff") {
					return { ...actor, x: index % 2 === 0 ? 32 : 68, y: 40 + index * 4, yaw: index % 2 === 0 ? 90 : 270 };
				}
				const angle = (Math.PI * 2 * index) / Math.max(1, current.actors.length);
				return {
					...actor,
					x: 50 + Math.cos(angle) * 14,
					y: 42 + Math.sin(angle) * 10,
					yaw: (angle * 180) / Math.PI + 90,
				};
			}),
		}));
		setMessage(t("studio.d3d.formationApplied"));
	};

	const buildPrompt = (cameraOverride?: StageCamera): string => {
		const camera = cameraOverride ?? activeCamera;
		const visibleActors = stage.actors.filter((actor) => actor.visible);
		const visibleProps = stage.props.filter((prop) => prop.visible);
		const actorText = visibleActors
			.map(
				(actor) =>
					`${actor.name} 位于 (${Math.round(actor.x)}, ${Math.round(actor.y)})，朝向 ${Math.round(actor.yaw)}°，姿态 ${t(`studio.d3d.pose.${actor.pose}`)}`,
			)
			.join("；");
		const propText = visibleProps
			.map((prop) => `${prop.name}(${t(`studio.d3d.prop.${prop.kind}`)}) 位于 (${Math.round(prop.x)}, ${Math.round(prop.y)})`)
			.join("；");
		const cameraText = camera
			? `${camera.label}，位置 (${Math.round(camera.x)}, ${Math.round(camera.y)})，高度 ${camera.height}m，朝向 ${Math.round(camera.yaw)}°，等效焦距 ${camera.focal}mm，画幅 ${camera.aspect}`
			: "";
		return [
			`3D 场景预演：${t(`studio.d3d.preset.${SCENE_PRESETS.find((preset) => preset.mood === stage.lightMood)?.id === "ancient-pavilion" ? "pavilion" : stage.lightMood === "day" ? "interior" : "neonStreet"}`)}`,
			actorText ? `角色站位：${actorText}` : undefined,
			propText ? `道具与白模：${propText}` : undefined,
			cameraText ? `摄影机：${cameraText}` : undefined,
			`灯光：${t(`studio.d3d.mood.${stage.lightMood}`)}，主光方向角 ${Math.round(stage.keyLightAngle)}°，环境补光 ${stage.ambientIntensity.toFixed(2)}`,
			stage.backdropName ? `360° 全景背景：${stage.backdropName}` : undefined,
			t("studio.d3d.promptSuffix", {
				camera: camera
					? `${camera.label}，朝向 ${Math.round(camera.yaw)}°，等效焦距 ${camera.focal}mm，画幅 ${camera.aspect}`
					: "默认机位",
			}),
		]
			.filter((part): part is string => Boolean(part))
			.join("\n");
	};

	const captureSceneImage = (): string | undefined => viewportRef.current?.capture() ?? undefined;
	const captureSnapshot = (label?: string) => {
		const imageUrl = captureSceneImage();
		const snapshot: Snapshot = {
			id: makeId("snap"),
			label: label || `${activeCamera?.label ?? "Camera"} · ${viewMode === "camera" ? t("studio.d3d.view.camera") : t("studio.d3d.view.director")}`,
			prompt: buildPrompt(),
			...(imageUrl ? { imageUrl } : {}),
		};
		setSnapshots((current) => [snapshot, ...current]);
		setMessage(t("studio.d3d.snapshotAdded"));
	};

	const recordMove = () => {
		const prompt = [
			buildPrompt(startCamera),
			endCamera && startCamera && endCamera.id !== startCamera.id
				? `运镜：从 ${startCamera.label} 平滑运动到 ${endCamera.label}，保持主体在画面中的空间关系与视线连续性。`
				: undefined,
		]
			.filter(Boolean)
			.join("\n");
		const imageUrl = captureSceneImage();
		const snapshot: Snapshot = {
			id: makeId("move"),
			label: `${startCamera?.label ?? "A"} → ${endCamera?.label ?? "B"}`,
			prompt,
			...(imageUrl ? { imageUrl } : {}),
		};
		setSnapshots((current) => [snapshot, ...current]);
		setPreviewProgress(0);
		setPreviewing(true);
		setMessage(t("studio.d3d.moveRecorded"));
	};

	const syncAllCameras = async () => {
		const viewport = viewportRef.current;
		if (!viewport || modelCodeBusy) return;
		setModelCodeBusy(true);
		try {
			const stageSummary = [
				stage.actors.length ? `角色：${stage.actors.map((actor) => actor.name).join("、")}` : "",
				stage.props.length ? `道具：${stage.props.map((prop) => prop.name).join("、")}` : "",
				stage.backdropName ? `背景：${stage.backdropName}` : "",
				`灯光：${stage.lightMood}`,
			].filter(Boolean).join("；");
			const captures: { label: string; prompt: string; imageDataUrl: string }[] = [];
			for (const camera of stage.cameras) {
				const imageDataUrl = viewport.captureCamera(camera);
				if (!imageDataUrl) continue;
				captures.push({
					label: camera.label,
					prompt: `${camera.label} 机位，焦距 ${camera.focal}mm，画幅 ${camera.aspect}。${stageSummary}`.trim(),
					imageDataUrl,
				});
			}
			if (captures.length === 0) {
				setMessage(t("studio.d3d.camerasSyncFailed"));
				return;
			}
			if (onSyncCameras) {
				const linked = await onSyncCameras(captures, stagePayload(stage, modelAssets, buildPrompt()));
				if (!Array.isArray(linked) || linked.length === 0) {
					setMessage(t("studio.d3d.camerasSyncFailed"));
					return;
				}
				updateStage((current) => ({
					...current,
					cameras: current.cameras.map((camera, index) => ({
						...camera,
						...(typeof linked[index] === "string" ? { linkedNodeId: linked[index] } : {}),
					}) as typeof camera),
				}));
			}
			setMessage(t("studio.d3d.camerasSynced"));
		} catch {
			setMessage(t("studio.d3d.camerasSyncFailed"));
		} finally {
			setModelCodeBusy(false);
		}
	};

	useEffect(() => {
		if (!autoSyncCameras || autoSyncDoneRef.current) return;
		autoSyncDoneRef.current = true;
		const timer = window.setTimeout(() => void syncAllCameras(), 250);
		return () => window.clearTimeout(timer);
	}, [autoSyncCameras]);

	const visibleFilter = (text: string) => !search.trim() || text.toLowerCase().includes(search.trim().toLowerCase());
	const filteredActors = stage.actors.filter((actor) => visibleFilter(actor.name));
	const filteredProps = stage.props.filter((prop) => visibleFilter(prop.name));
	const filteredCameras = stage.cameras.filter((camera) => visibleFilter(camera.label));
	const tabs: readonly { id: LeftTab; labelKey: string; icon: string }[] = [
		{ id: "scene", labelKey: "studio.d3d.tab.scene", icon: "icon-[lucide--list-tree]" },
		{ id: "actors", labelKey: "studio.d3d.tab.actors", icon: "icon-[lucide--users]" },
		{ id: "cameras", labelKey: "studio.d3d.tab.cameras", icon: "icon-[lucide--video]" },
		{ id: "props", labelKey: "studio.d3d.tab.props", icon: "icon-[lucide--box]" },
		{ id: "light", labelKey: "studio.d3d.tab.light", icon: "icon-[lucide--sun]" },
		{ id: "snapshots", labelKey: "studio.d3d.tab.snapshots", icon: "icon-[lucide--image]" },
	];

	const previewCamera =
		previewing && startCamera && endCamera
			? {
					...startCamera,
					x: startCamera.x + (endCamera.x - startCamera.x) * previewProgress,
					y: startCamera.y + (endCamera.y - startCamera.y) * previewProgress,
					height: startCamera.height + (endCamera.height - startCamera.height) * previewProgress,
					yaw: startCamera.yaw + (endCamera.yaw - startCamera.yaw) * previewProgress,
					focal: startCamera.focal + (endCamera.focal - startCamera.focal) * previewProgress,
				}
			: activeCamera;
	const promptValue = promptDraft ?? buildPrompt();

	return (
		<div className="cc-d3d-root flex h-full min-h-0 flex-col">
			<header className="cc-d3d-header">
				<div className="cc-d3d-header-left">
					<button type="button" className="cc-d3d-header-btn" onClick={onClose}>
						{t("studio.nav.backToCanvas")}
					</button>
					<h1 className="cc-d3d-title m-0">{t("connectionMenu.item.studio3d")}</h1>
				</div>
				<div className="cc-d3d-header-center">
					<button
						type="button"
						aria-label={t("action.undo")}
						title={t("action.undo")}
						disabled={history.past.length === 0}
						className="cc-d3d-header-btn cc-d3d-header-btn-icon"
						onClick={undo}
					>
						<span className="icon-[lucide--undo-2] block size-4" aria-hidden="true" />
					</button>
					<button
						type="button"
						aria-label={t("action.redo")}
						title={t("action.redo")}
						disabled={history.future.length === 0}
						className="cc-d3d-header-btn cc-d3d-header-btn-icon"
						onClick={redo}
					>
						<span className="icon-[lucide--redo-2] block size-4" aria-hidden="true" />
					</button>
					<div className="cc-d3d-segmented">
						<button
							type="button"
							aria-pressed={viewMode === "director"}
							className={`cc-d3d-seg-btn${viewMode === "director" ? " active" : ""}`}
							onClick={() => setViewMode("director")}
						>
							{t("studio.d3d.view.director")}
						</button>
						<button
							type="button"
							aria-pressed={viewMode === "camera"}
							className={`cc-d3d-seg-btn${viewMode === "camera" ? " active" : ""}`}
							onClick={() => setViewMode("camera")}
						>
							{t("studio.d3d.view.camera")}
						</button>
					</div>
					<select
						aria-label={t("studio.d3d.activeCamera")}
						className="cc-d3d-header-select"
						value={activeCamera?.id ?? ""}
						onChange={(event) => {
							const id = event.target.value;
							updateStage((current) => ({ ...current, activeCameraId: id }));
							setSelectedActorId(null);
							setSelectedPropId(null);
							setSelectedCameraId(id);
						}}
					>
						{stage.cameras.map((camera) => (
							<option key={camera.id} value={camera.id}>
								{camera.label}
							</option>
						))}
					</select>
				</div>
				<div className="cc-d3d-header-right">
					<button type="button" className="cc-d3d-header-btn" onClick={syncAllCameras}>
						{t("studio.d3d.syncCameras")}
					</button>
					<button type="button" className="cc-d3d-header-btn" onClick={recordMove}>
						{previewing ? t("studio.d3d.recording") : t("studio.d3d.recordMove")}
					</button>
					<button type="button" className="cc-d3d-header-btn" onClick={() => captureSnapshot()}>
						{t("studio.d3d.capture")}
					</button>
				</div>
			</header>

			<nav className="cc-d3d-rail" aria-label={t("studio.d3d.inspector")}>
				{tabs.map((tab) => (
					<button
						key={tab.id}
						type="button"
						aria-pressed={leftTab === tab.id}
						className={`cc-d3d-rail-btn${leftTab === tab.id ? " active" : ""}`}
						data-testid={`d3d-rail-${tab.id}`}
						onClick={() => setLeftTab(tab.id)}
					>
						<span className={`cc-d3d-rail-icon ${tab.icon} block size-3.5`} aria-hidden="true" />
						<span className="cc-d3d-rail-label">{t(tab.labelKey)}</span>
					</button>
				))}
			</nav>
			<div className="cc-d3d-body">
				<aside className="cc-d3d-left-drawer">
					<div className="cc-d3d-panel-scroll min-h-0 flex-1 overflow-y-auto">
						{leftTab === "scene" ? (
							<div className="flex flex-col gap-2">
								<div className="cc-d3d-search-box">
									<span className="icon-[lucide--search] block size-3.5 shrink-0" aria-hidden="true" />
									<input
										type="text"
										className="cc-d3d-input-bare"
										placeholder={t("studio.d3d.searchHierarchy")}
										value={search}
										onChange={(event) => setSearch(event.target.value)}
									/>
								</div>
								<div className="cc-d3d-section-label">
									{t("studio.d3d.presets")}
								</div>
								<div className="flex flex-col gap-1">
									{SCENE_PRESETS.map((preset) => (
										<button
											key={preset.id}
											type="button"
											className="cc-d3d-btn cc-d3d-btn-sm text-left"
											onClick={() => applyPreset(preset)}
										>
											{t(preset.nameKey)}
										</button>
									))}
								</div>
								<div className="cc-d3d-tree-group">
									<div className="cc-d3d-tree-group-title">
										<span>{t("studio.d3d.actorsGroup")} ({filteredActors.length})</span>
									</div>
									{filteredActors.map((actor) => (
										<div
											key={actor.id}
											className={`cc-d3d-tree-row${selectedActorId === actor.id ? " active" : ""}`}
										>
											<button
												type="button"
												className="cc-d3d-tree-select"
												onClick={() => {
													setSelectedActorId(actor.id);
													setSelectedPropId(null);
												}}
											>
												<span className="size-2 shrink-0 rounded-full" style={{ background: actor.color }} />
												<span className="cc-d3d-tree-label">{actor.name}</span>
											</button>
											<span className="cc-d3d-mono text-[10px] shrink-0">
												{t(`studio.d3d.pose.${actor.pose}`)}
											</span>
										</div>
									))}
								</div>
								<div className="cc-d3d-tree-group">
									<div className="cc-d3d-tree-group-title">
										<span>{t("studio.d3d.propsGroup")} ({filteredProps.length})</span>
									</div>
									{filteredProps.map((prop) => (
										<div
											key={prop.id}
											className={`cc-d3d-tree-row${selectedPropId === prop.id ? " active" : ""}`}
										>
											<button
												type="button"
												className="cc-d3d-tree-select"
												onClick={() => {
													setSelectedPropId(prop.id);
													setSelectedActorId(null);
												}}
											>
												<span className="size-2 shrink-0 rounded-sm" style={{ background: prop.color }} />
												<span className="cc-d3d-tree-label">{prop.name}</span>
											</button>
										</div>
									))}
								</div>
								<div className="cc-d3d-tree-group">
									<div className="cc-d3d-tree-group-title">
										<span>{t("studio.d3d.camerasGroup")} ({filteredCameras.length})</span>
									</div>
									{filteredCameras.map((camera) => (
										<div
											key={camera.id}
											className={`cc-d3d-tree-row${activeCamera?.id === camera.id ? " active" : ""}`}
										>
											<button
												type="button"
												className="cc-d3d-tree-select"
												onClick={() => {
													updateStage((current) => ({ ...current, activeCameraId: camera.id }));
													setSelectedActorId(null);
													setSelectedPropId(null);
													setSelectedCameraId(camera.id);
												}}
											>
												<span className="icon-[lucide--video] block size-3.5 shrink-0" aria-hidden="true" />
												<span className="cc-d3d-tree-label">{camera.label}</span>
											</button>
											<span className="cc-d3d-mono text-[10px] shrink-0">{camera.focal}mm</span>
										</div>
									))}
								</div>
							</div>
						) : null}

						{leftTab === "actors" ? (
							<div className="cc-d3d-card-list flex flex-col gap-2.5">
								<button
									type="button"
									className="cc-d3d-btn"
									onClick={addActor}
								>
									+ {t("studio.d3d.addActor")}
								</button>
								<div className="cc-d3d-section-label">
									{t("studio.d3d.formations")}
								</div>
								<div className="grid grid-cols-2 gap-1.5">
									{(["ots", "chase", "standoff", "trio"] as const).map((formation) => (
										<button
											key={formation}
											type="button"
											className="cc-d3d-btn cc-d3d-btn-sm"
											onClick={() => applyFormation(formation)}
										>
											{t(`studio.d3d.formation.${formation}`)}
										</button>
									))}
								</div>
								<div className="cc-d3d-tree-group">
									<div className="cc-d3d-tree-group-title">
										<span>{t("studio.d3d.stageActors")}</span>
									</div>
									{stage.actors.map((actor) => (
										<div
											key={actor.id}
											className={`cc-d3d-tree-row${selectedActorId === actor.id ? " active" : ""}`}
										>
											<button
												type="button"
												className="cc-d3d-tree-select"
												onClick={() => {
													setSelectedActorId(actor.id);
													setSelectedPropId(null);
												}}
											>
												<span className="size-2 shrink-0 rounded-full" style={{ background: actor.color }} />
												<span className="cc-d3d-tree-label">{actor.name}</span>
											</button>
											<span className="cc-d3d-mono text-[10px] shrink-0">
												({Math.round(actor.x)}, {Math.round(actor.y)}) · {t(`studio.d3d.pose.${actor.pose}`)}
											</span>
											<button
												type="button"
												className="text-muted-foreground hover:text-foreground"
												aria-label={t("studio.d3d.toggleVisibility")}
												onClick={() => patchActor(actor.id, { visible: !actor.visible })}
											>
												{actor.visible ? "◉" : "○"}
											</button>
											<button
												type="button"
												className="text-muted-foreground hover:text-destructive"
												aria-label={t("studio.d3d.remove")}
												onClick={() => deleteActor(actor.id)}
											>
												×
											</button>
										</div>
									))}
								</div>
							</div>
						) : null}

						{leftTab === "cameras" ? (
							<div className="cc-d3d-card-list flex flex-col gap-2.5">
								<button
									type="button"
									className="cc-d3d-btn"
									onClick={addCamera}
								>
									+ {t("studio.d3d.addCamera")}
								</button>
								<div className="cc-d3d-section-label">
									{t("studio.d3d.lensPresets")}
								</div>
								<div className="flex flex-wrap gap-1.5">
									{FOCAL_PRESETS.map((focal) => (
										<button
											key={focal}
											type="button"
											aria-pressed={activeCamera?.focal === focal}
											className={`cc-d3d-btn cc-d3d-btn-sm ${
												activeCamera?.focal === focal ? "text-primary" : "text-muted-foreground"
											}`}
											onClick={() => activeCamera && patchCamera(activeCamera.id, { focal })}
										>
											{focal}mm
										</button>
									))}
								</div>
								<div className="cc-d3d-section-label">
									{t("studio.d3d.cameraMove")}
								</div>
								<div className="cc-d3d-ab-row">
									<label className="cc-d3d-field flex-1 min-w-0">
										<span className="cc-d3d-label">{t("studio.d3d.startCamera")}</span>
										<select
											className="cc-d3d-input"
											value={stage.startCameraId}
											onChange={(event) => updateStage((current) => ({ ...current, startCameraId: event.target.value }))}
										>
											{stage.cameras.map((camera) => (
												<option key={camera.id} value={camera.id}>
													{camera.label}
												</option>
											))}
										</select>
									</label>
									<span aria-hidden="true">→</span>
									<label className="cc-d3d-field flex-1 min-w-0">
										<span className="cc-d3d-label">{t("studio.d3d.endCamera")}</span>
										<select
											className="cc-d3d-input"
											value={stage.endCameraId}
											onChange={(event) => updateStage((current) => ({ ...current, endCameraId: event.target.value }))}
										>
											{stage.cameras.map((camera) => (
												<option key={camera.id} value={camera.id}>
													{camera.label}
												</option>
											))}
										</select>
									</label>
								</div>
								<button
									type="button"
									className="cc-d3d-btn"
									onClick={() => {
										setPreviewProgress(0);
										setPreviewing(true);
									}}
								>
									{t("studio.d3d.previewMove")}
								</button>
								<button
									type="button"
									disabled={recordingVideo}
									className="cc-d3d-btn disabled:opacity-50"
									onClick={() => void recordWhiteModelVideo()}
								>
									{recordingVideo ? t("studio.d3d.recordingVideo") : t("studio.d3d.recordVideo")}
								</button>
							</div>
						) : null}

						{leftTab === "props" ? (
							<div className="cc-d3d-card-list flex flex-col gap-2.5">
								<input
									ref={modelInputRef}
									className="hidden"
									type="file"
									accept=".glb,.gltf,.obj"
									onChange={(event) => {
										const file = event.target.files?.[0];
										event.target.value = "";
										if (file) {
											const extension = file.name.split(".").pop()?.toLowerCase();
											const format = extension === "obj" ? "obj" : extension === "gltf" ? "gltf" : "glb";
											const propId = addProp("model", file.name);
											void (format === "obj"
												? file.text().then((text) => ({ format: format as Imported3DModel["format"], data: text as ArrayBuffer | string }))
												: file.arrayBuffer().then((buffer) => ({ format: format as Imported3DModel["format"], data: buffer as ArrayBuffer | string }))
											).then((asset) => {
												setModelAssets((current) => ({ ...current, [propId]: { name: file.name, ...asset } }));
												setMessage(t("studio.d3d.modelImported", { name: file.name }));
											});
										}
									}}
								/>
								<div className="flex gap-1.5">
									<button
										type="button"
										className="cc-d3d-btn flex-1"
										onClick={() => modelInputRef.current?.click()}
									>
										{t("studio.d3d.uploadModel")}
									</button>
									<button
										type="button"
										className="cc-d3d-btn"
										onClick={() => setModelCodeOpen(true)}
									>
										{t("studio.d3d.modelCode")}
									</button>
								</div>
								{modelCode ? (
									<div className="cc-d3d-item-card flex-col items-stretch">
										<pre className="m-0 max-h-48 overflow-auto whitespace-pre-wrap text-[10px] leading-relaxed">{modelCode}</pre>
										<div className="flex gap-1.5">
											<button
												type="button"
												className="cc-d3d-btn cc-d3d-btn-sm flex-1"
												onClick={() => {
													void navigator.clipboard?.writeText(modelCode).then(() => setMessage(t("studio.d3d.codeCopied"))).catch(() => setMessage(t("studio.d3d.copyFailed")));
												}}
											>
												{t("studio.d3d.copyCode")}
											</button>
											<button
												type="button"
												className="cc-d3d-btn cc-d3d-btn-sm"
												onClick={() => setModelCode(null)}
											>
												×
											</button>
										</div>
									</div>
								) : null}
								<div className="cc-d3d-section-label">
									{t("studio.d3d.propPalette")}
								</div>
								<div className="grid grid-cols-2 gap-1.5">
									{PROP_KINDS.map((kind) => (
										<button
											key={kind}
											type="button"
											className="cc-d3d-btn cc-d3d-btn-sm"
											onClick={() => addProp(kind)}
										>
											{t(`studio.d3d.prop.${kind}`)}
										</button>
									))}
								</div>
								<div className="cc-d3d-tree-group">
									<div className="cc-d3d-tree-group-title">
										<span>{t("studio.d3d.propsGroup")} ({stage.props.length})</span>
									</div>
									{stage.props.map((prop) => (
										<div key={prop.id} className="cc-d3d-tree-row">
											<button
												type="button"
												className="cc-d3d-tree-select"
												onClick={() => {
													setSelectedPropId(prop.id);
													setSelectedActorId(null);
												}}
											>
												<span className="size-2 shrink-0 rounded-sm" style={{ background: prop.color }} />
												<span className="cc-d3d-tree-label">{prop.name}</span>
											</button>
											<button
												type="button"
												aria-label={t("studio.d3d.duplicate")}
												title={t("studio.d3d.duplicate")}
												onClick={() => {
													const id = makeId("prop");
													updateStage((current) => ({
														...current,
														props: [...current.props, { ...prop, id, x: prop.x + 4, y: prop.y + 4 }],
													}));
												}}
											>
												⧉
											</button>
											<button type="button" aria-label={t("studio.d3d.remove")} onClick={() => deleteProp(prop.id)}>
												×
											</button>
										</div>
									))}
								</div>
							</div>
						) : null}

						{leftTab === "light" ? (
							<div className="flex flex-col gap-3 text-xs">
								<div className="cc-d3d-section-label">
									{t("studio.d3d.lightingMood")}
								</div>
								<div className="cc-d3d-card-list grid grid-cols-2 gap-1.5">
									{LIGHT_MOODS.map((mood) => (
										<button
											key={mood}
											type="button"
											aria-pressed={stage.lightMood === mood}
											className={`cc-d3d-item-card${stage.lightMood === mood ? " active" : ""}`}
											onClick={() => updateStage((current) => ({ ...current, lightMood: mood }))}
										>
											<span className="cc-d3d-item-card-title">{t(`studio.d3d.mood.${mood}`)}</span>
										</button>
									))}
								</div>
								<div className="cc-d3d-slider-field">
									<div className="cc-d3d-slider-head">
										<span>{t("studio.d3d.keyLight")}</span>
										<span className="cc-d3d-mono">{Math.round(stage.keyLightAngle)}°</span>
									</div>
									<input
										type="range"
										min={0}
										max={360}
										value={stage.keyLightAngle}
										onChange={(event) =>
											updateStage((current) => ({ ...current, keyLightAngle: Number(event.target.value) }))
										}
									/>
								</div>
								<div className="cc-d3d-slider-field">
									<div className="cc-d3d-slider-head">
										<span>{t("studio.d3d.ambient")}</span>
										<span className="cc-d3d-mono">{stage.ambientIntensity.toFixed(2)}</span>
									</div>
									<input
										type="range"
										min={0}
										max={2}
										step={0.05}
										value={stage.ambientIntensity}
										onChange={(event) =>
											updateStage((current) => ({ ...current, ambientIntensity: Number(event.target.value) }))
										}
									/>
								</div>
								<div className="flex flex-wrap gap-1.5">
									<button
										type="button"
										className="cc-d3d-btn cc-d3d-btn-sm"
										onClick={() => updateStage((current) => ({ ...current, showGrid: !current.showGrid }))}
									>
										{stage.showGrid ? t("studio.d3d.hideGrid") : t("studio.d3d.showGrid")}
									</button>
									<button
										type="button"
										className="cc-d3d-btn cc-d3d-btn-sm"
										onClick={() => updateStage((current) => ({ ...current, showThirds: !current.showThirds }))}
									>
										{stage.showThirds ? t("studio.d3d.hideThirds") : t("studio.d3d.showThirds")}
									</button>
								</div>
								<input
									ref={backdropInputRef}
									className="hidden"
									type="file"
									accept="image/*"
									onChange={(event) => {
										const file = event.target.files?.[0];
										event.target.value = "";
										if (!file) return;
										const url = URL.createObjectURL(file);
										setBackdropUrl(url);
										updateStage((current) => ({ ...current, backdropName: file.name }));
									}}
								/>
								<button
									type="button"
									className="cc-d3d-btn cc-d3d-btn-sm"
									onClick={() => backdropInputRef.current?.click()}
								>
									{t("studio.d3d.uploadBackdrop")}
								</button>
								{stage.backdropName ? (
									<button
										type="button"
										className="text-left text-[11px] text-muted-foreground underline"
										onClick={() => {
											setBackdropUrl(null);
											updateStage((current) => ({ ...current, backdropName: undefined }));
										}}
									>
										{t("studio.d3d.clearBackdrop")} · {stage.backdropName}
									</button>
								) : null}
							</div>
						) : null}

						{leftTab === "snapshots" ? (
							<div className="cc-d3d-snap-grid">
								{snapshots.length === 0 ? (
									<div className="cc-d3d-muted-note">{t("studio.d3d.noSnapshots")}</div>
								) : (
									snapshots.map((snapshot) => (
										<div key={snapshot.id} className="cc-d3d-snap-card">
											<div
												className="cc-d3d-snap-thumb-btn relative flex items-end p-2 text-[10px] font-medium text-white"
												style={{
													background: snapshot.imageUrl ? undefined : MOOD_BACKGROUNDS[stage.lightMood],
												}}
											>
												{snapshot.imageUrl ? (
													<img src={snapshot.imageUrl} alt={snapshot.label} className="cc-d3d-snap-img" />
												) : null}
												<span className="relative rounded bg-black/55 px-1.5 py-0.5">{snapshot.label}</span>
											</div>
											<div className="cc-d3d-snap-meta">
												<span className="cc-d3d-snap-label">{snapshot.label}</span>
											</div>
											<div className="flex items-center gap-1 px-1.5 pb-1.5">
												<button
													type="button"
													className="cc-d3d-btn cc-d3d-btn-sm flex-1"
													onClick={() => {
														onApplyPrompt(t("connectionMenu.item.studio3d"), snapshot.prompt, snapshot.imageUrl);
														onClose();
													}}
												>
													{t("studio.d3d.sendToCanvas")}
												</button>
												<button
													type="button"
													className="cc-d3d-btn cc-d3d-btn-sm"
													onClick={() => setSnapshots((current) => current.filter((item) => item.id !== snapshot.id))}
												>
													×
												</button>
											</div>
										</div>
									))
								)}
							</div>
						) : null}
					</div>
				</aside>

				<main className="cc-d3d-center relative flex min-h-[280px] flex-col bg-[radial-gradient(circle_at_50%_35%,#1e293b_0%,#0b1120_65%,#05070d_100%)]">
					<div className="cc-d3d-viewfinder-layer pointer-events-none absolute inset-0 z-10">
						<div className="cc-d3d-viewfinder-hud" data-testid="d3d-viewfinder-hud">
							<span className="cc-d3d-rec-dot" data-recording={previewing || undefined} aria-hidden="true" />
							<span>
								{activeCamera?.label} · {activeCamera?.focal}mm · {activeCamera?.aspect}
							</span>
							<span className="cc-d3d-hud-sep" aria-hidden="true" />
							<span>{t(`studio.d3d.mood.${stage.lightMood}`)}</span>
						</div>
						<div className="cc-d3d-cinema-gate" aria-hidden="true" />
						{stage.showThirds ? (
							<div className="cc-d3d-thirds-grid" data-testid="d3d-thirds-grid" aria-hidden="true">
								<span className="cc-d3d-thirds-v1" />
								<span className="cc-d3d-thirds-v2" />
								<span className="cc-d3d-thirds-h1" />
								<span className="cc-d3d-thirds-h2" />
							</div>
						) : null}
						<div className="cc-d3d-axis-gizmo" aria-hidden="true">
							<div className="cc-d3d-axis-row">
								<span className="cc-d3d-axis-btn cc-d3d-axis-x">X</span>
								<span className="cc-d3d-axis-btn cc-d3d-axis-y">Y</span>
								<span className="cc-d3d-axis-btn cc-d3d-axis-z">Z</span>
							</div>
						</div>
						<div className="cc-d3d-viewfinder-hint">{t("studio.d3d.viewfinderHint")}</div>
					</div>
					{backdropUrl ? (
						<div
							className="pointer-events-none absolute inset-0 bg-cover bg-center opacity-35"
							style={{ backgroundImage: `url(${backdropUrl})` }}
						/>
					) : null}
					<Director3DViewport3D
						ref={viewportRef}
						stage={stage}
						viewMode={viewMode}
						activeCameraId={stage.activeCameraId}
						previewCamera={previewing ? previewCamera : undefined}
						transformMode={transformMode}
						selectedActorId={selectedActorId}
						selectedPropId={selectedPropId}
						backdropUrl={backdropUrl}
						modelAssets={modelAssets}
						webglErrorLabel={t("studio.d3d.webglUnavailable")}
						onSelectActor={(id) => {
							setSelectedActorId(id);
							setSelectedPropId(null);
						}}
						onSelectProp={(id) => {
							setSelectedPropId(id);
							setSelectedActorId(null);
						}}
						onSelectCamera={(id) => {
							updateStage((current) => ({ ...current, activeCameraId: id }));
							setSelectedCameraId(id);
						}}
						onTransformActor={(id, patch) => patchActor(id, patch)}
						onTransformProp={(id, patch) => patchProp(id, patch)}
					/>
					<div className="relative flex flex-wrap items-center justify-between gap-2 border-t border-white/10 bg-black/30 px-3 py-2 text-[11px] text-white/70">
						<div className="flex items-center gap-1">
							{(["translate", "rotate", "scale"] as const).map((mode) => (
								<button
									key={mode}
									type="button"
									aria-pressed={transformMode === mode}
									className={`cc-d3d-tool-pill-btn${transformMode === mode ? " active" : ""}`}
									onClick={() => setTransformMode(mode)}
								>
									{t(`studio.d3d.transform.${mode}`)}
								</button>
							))}
							<button
								type="button"
								className="cc-d3d-tool-pill-btn"
								onClick={() => updateStage((current) => ({ ...current, showThirds: !current.showThirds }))}
							>
								{t("studio.d3d.thirdsShort")}
							</button>
							<button
								type="button"
								className="cc-d3d-tool-pill-btn"
								onClick={() => captureSnapshot()}
							>
								{t("studio.d3d.snapshotShort")}
							</button>
						</div>
						<span>
							{activeCamera?.label} · {activeCamera?.focal}mm · {activeCamera?.aspect}
						</span>
						<span>{t(`studio.d3d.mood.${stage.lightMood}`)}</span>
					</div>
					{message ? (
						<div className="cc-d3d-float-pill pointer-events-none absolute top-3 left-1/2 -translate-x-1/2">
							{message}
						</div>
					) : null}
				<div className="cc-d3d-bottom-dock">
					<div className="cc-d3d-prompt-bar">
						<span className="cc-d3d-prompt-icon icon-[lucide--sparkles]" aria-hidden="true" />
						<textarea
							className="cc-d3d-prompt-input"
							data-testid="d3d-prompt-input"
							rows={2}
							value={promptValue}
							onChange={(event) => setPromptDraft(event.target.value)}
						/>
					</div>
					<button
						type="button"
						className="cc-d3d-btn"
						data-testid="d3d-open-model-code"
						onClick={() => setModelCodeOpen(true)}
					>
						{t("studio.d3d.scultaTitle")}
					</button>
					<button
						type="button"
						className="cc-d3d-header-btn-primary"
						onClick={() => {
							onApplyPrompt(
								t("studio.d3d.nodeName"),
								promptValue,
								captureSceneImage(),
								stagePayload(stage, modelAssets, promptValue),
								sourceNodeId,
							);
							onClose();
						}}
					>
						{t("studio.d3d.apply")}
					</button>
				</div>
				</main>

				<aside className="cc-d3d-inspector flex min-h-0 flex-col gap-2 overflow-hidden">
					<div className="cc-d3d-inspector-head"><h2 className="cc-d3d-panel-header m-0">{t("studio.d3d.inspector")}</h2></div>
					<div className="cc-d3d-panel-scroll min-h-0 flex-1 overflow-y-auto">
						{selectedActor ? (
							<div className="flex flex-col gap-2 text-xs">
								<label className="cc-d3d-field">
									<span className="cc-d3d-label">{t("studio.d3d.name")}</span>
									<input
										className="cc-d3d-input"
										value={selectedActor.name}
										onChange={(event) => patchActor(selectedActor.id, { name: event.target.value })}
									/>
								</label>
								<div className="grid grid-cols-2 gap-2">
									<label className="cc-d3d-field">
										<span className="cc-d3d-label">X</span>
										<input
											type="number"
											className="cc-d3d-input"
											value={Math.round(selectedActor.x)}
											onChange={(event) => patchActor(selectedActor.id, { x: Number(event.target.value) || 0 })}
										/>
									</label>
									<label className="cc-d3d-field">
										<span className="cc-d3d-label">Y</span>
										<input
											type="number"
											className="cc-d3d-input"
											value={Math.round(selectedActor.y)}
											onChange={(event) => patchActor(selectedActor.id, { y: Number(event.target.value) || 0 })}
										/>
									</label>
								</div>
								<div className="cc-d3d-slider-field">
									<div className="cc-d3d-slider-head">
										<span>{t("studio.d3d.yaw")}</span>
										<span className="cc-d3d-mono">{Math.round(selectedActor.yaw)}°</span>
									</div>
									<input
										type="range"
										min={0}
										max={360}
										value={selectedActor.yaw}
										onChange={(event) => patchActor(selectedActor.id, { yaw: Number(event.target.value) })}
									/>
								</div>
								<div className="cc-d3d-slider-field">
									<div className="cc-d3d-slider-head">
										<span>{t("studio.d3d.scale")}</span>
										<span className="cc-d3d-mono">{selectedActor.scale.toFixed(2)}x</span>
									</div>
									<input
										type="range"
										min={0.5}
										max={2}
										step={0.05}
										value={selectedActor.scale}
										onChange={(event) => patchActor(selectedActor.id, { scale: Number(event.target.value) })}
									/>
								</div>
								<div className="cc-d3d-field">
									<span className="cc-d3d-label">{t("studio.d3d.actors")}</span>
									<div className="cc-d3d-swatches">
										{ACTOR_COLORS.map((color) => (
											<button
												key={color}
												type="button"
												className={`cc-d3d-swatch-btn${selectedActor.color === color ? " active" : ""}`}
												aria-label={`Color ${color}`}
												aria-pressed={selectedActor.color === color}
												onClick={() => patchActor(selectedActor.id, { color })}
											>
												<svg viewBox="0 0 18 18" className="cc-d3d-swatch-svg" aria-hidden="true">
													<circle cx="9" cy="9" r="7" fill={color} />
												</svg>
											</button>
										))}
									</div>
								</div>
								<div className="cc-d3d-section-label">{t("studio.d3d.posePresets")}</div>
								<div className="flex flex-wrap gap-1">
									{POSE_PRESETS.map((pose) => (
										<button
											key={pose}
											type="button"
											aria-pressed={selectedActor.pose === pose}
											className={`cc-d3d-btn cc-d3d-btn-sm ${
												selectedActor.pose === pose ? "text-primary" : "text-muted-foreground"
											}`}
											onClick={() => patchActor(selectedActor.id, { pose })}
										>
											{t(`studio.d3d.pose.${pose}`)}
										</button>
									))}
								</div>
								<div className="cc-d3d-section-label">{t("studio.d3d.jointTuning")}</div>
								<div className="cc-d3d-slider-field">
									<div className="cc-d3d-slider-head">
										<span>{t("studio.d3d.headTurn")}</span>
										<span className="cc-d3d-mono">{Math.round(selectedActor.headTurn ?? 0)}°</span>
									</div>
									<input
										type="range"
										min={-60}
										max={60}
										value={selectedActor.headTurn ?? 0}
										onChange={(event) => patchActor(selectedActor.id, { headTurn: Number(event.target.value) })}
									/>
								</div>
								<div className="cc-d3d-slider-field">
									<div className="cc-d3d-slider-head">
										<span>{t("studio.d3d.armRaise")}</span>
										<span className="cc-d3d-mono">{(selectedActor.armRaise ?? 0).toFixed(1)}</span>
									</div>
									<input
										type="range"
										min={-1}
										max={2}
										step={0.05}
										value={selectedActor.armRaise ?? 0}
										onChange={(event) => patchActor(selectedActor.id, { armRaise: Number(event.target.value) })}
									/>
								</div>
								<div className="cc-d3d-slider-field">
									<div className="cc-d3d-slider-head">
										<span>{t("studio.d3d.lean")}</span>
										<span className="cc-d3d-mono">{Math.round(selectedActor.lean ?? 0)}°</span>
									</div>
									<input
										type="range"
										min={-35}
										max={35}
										value={selectedActor.lean ?? 0}
										onChange={(event) => patchActor(selectedActor.id, { lean: Number(event.target.value) })}
									/>
								</div>
								<button
									type="button"
									className="cc-d3d-btn cc-d3d-btn-sm"
									onClick={() => patchActor(selectedActor.id, { headTurn: 0, armRaise: 0, lean: 0 })}
								>
									{t("studio.d3d.resetJoints")}
								</button>
								<div className="flex gap-1.5">
									<button
										type="button"
										className="cc-d3d-btn flex-1"
										onClick={() => patchActor(selectedActor.id, { visible: !selectedActor.visible })}
									>
										{selectedActor.visible ? t("studio.d3d.hide") : t("studio.d3d.show")}
									</button>
									<button
										type="button"
										className="cc-d3d-btn cc-d3d-btn-sm flex-1 text-destructive"
										onClick={() => deleteActor(selectedActor.id)}
									>
										{t("studio.d3d.remove")}
									</button>
								</div>
							</div>
						) : selectedProp ? (
							<div className="flex flex-col gap-2 text-xs">
								<label className="cc-d3d-field">
									<span className="cc-d3d-label">{t("studio.d3d.name")}</span>
									<input
										className="cc-d3d-input"
										value={selectedProp.name}
										onChange={(event) => patchProp(selectedProp.id, { name: event.target.value })}
									/>
								</label>
								<div className="grid grid-cols-2 gap-2">
									<label className="cc-d3d-field">
										<span className="cc-d3d-label">X</span>
										<input
											type="number"
											className="cc-d3d-input"
											value={Math.round(selectedProp.x)}
											onChange={(event) => patchProp(selectedProp.id, { x: Number(event.target.value) || 0 })}
										/>
									</label>
									<label className="cc-d3d-field">
										<span className="cc-d3d-label">Y</span>
										<input
											type="number"
											className="cc-d3d-input"
											value={Math.round(selectedProp.y)}
											onChange={(event) => patchProp(selectedProp.id, { y: Number(event.target.value) || 0 })}
										/>
									</label>
								</div>
								<div className="cc-d3d-slider-field">
									<div className="cc-d3d-slider-head">
										<span>{t("studio.d3d.scale")}</span>
										<span className="cc-d3d-mono">{selectedProp.scale.toFixed(2)}x</span>
									</div>
									<input
										type="range"
										min={0.4}
										max={2.5}
										step={0.05}
										value={selectedProp.scale}
										onChange={(event) => patchProp(selectedProp.id, { scale: Number(event.target.value) })}
									/>
								</div>
								<div className="cc-d3d-field">
									<span className="cc-d3d-label">{t("studio.d3d.propsGroup")}</span>
									<div className="cc-d3d-swatches">
										{PROP_COLORS.map((color) => (
											<button
												key={color}
												type="button"
												className={`cc-d3d-swatch-btn${selectedProp.color === color ? " active" : ""}`}
												aria-label={`Prop color ${color}`}
												aria-pressed={selectedProp.color === color}
												onClick={() => patchProp(selectedProp.id, { color })}
											>
												<svg viewBox="0 0 18 18" className="cc-d3d-swatch-svg" aria-hidden="true">
													<circle cx="9" cy="9" r="7" fill={color} />
												</svg>
											</button>
										))}
									</div>
								</div>
								<div className="flex gap-1.5">
									<button
										type="button"
										className="cc-d3d-btn flex-1"
										onClick={() => {
											const id = makeId("prop");
											updateStage((current) => ({
												...current,
												props: [...current.props, { ...selectedProp, id, x: selectedProp.x + 4, y: selectedProp.y + 4 }],
											}));
											setModelAssets((current) => {
												const source = current[selectedProp.id];
												return source ? { ...current, [id]: { ...source } } : current;
											});
										}}
									>
										{t("studio.d3d.duplicate")}
									</button>
									<button
										type="button"
										className="cc-d3d-btn cc-d3d-btn-sm flex-1 text-destructive"
										onClick={() => deleteProp(selectedProp.id)}
									>
										{t("studio.d3d.remove")}
									</button>
								</div>
							</div>
						) : selectedCamera ? (
							<div className="flex flex-col gap-2 text-xs">
								<label className="cc-d3d-field">
									<span className="cc-d3d-label">{t("studio.d3d.cameraLabel")}</span>
									<input
										className="cc-d3d-input"
										value={selectedCamera.label}
										onChange={(event) => patchCamera(selectedCamera.id, { label: event.target.value })}
									/>
								</label>
								<div className="flex flex-wrap gap-1">
									{(["16:9", "9:16", "1:1"] as const).map((aspect) => (
										<button
											key={aspect}
											type="button"
											aria-pressed={selectedCamera.aspect === aspect}
											className={`cc-d3d-btn cc-d3d-btn-sm ${
												selectedCamera.aspect === aspect ? "text-primary" : "text-muted-foreground"
											}`}
											onClick={() => patchCamera(selectedCamera.id, { aspect })}
										>
											{aspect}
										</button>
									))}
								</div>
								<div className="cc-d3d-slider-field">
									<div className="cc-d3d-slider-head">
										<span>{t("studio.d3d.focal")}</span>
										<span className="cc-d3d-mono">{selectedCamera.focal}mm</span>
									</div>
									<input
										type="range"
										min={14}
										max={200}
										value={selectedCamera.focal}
										onChange={(event) => patchCamera(selectedCamera.id, { focal: Number(event.target.value) })}
									/>
								</div>
								<div className="cc-d3d-xyz-grid grid grid-cols-2 gap-2">
									<label className="cc-d3d-field cc-d3d-xyz-cell">
										<span className="cc-d3d-label cc-d3d-xyz-tag">X</span>
										<input
											type="number"
											className="cc-d3d-input cc-d3d-num-input"
											value={Math.round(selectedCamera.x)}
											onChange={(event) => patchCamera(selectedCamera.id, { x: Number(event.target.value) || 0 })}
										/>
									</label>
									<label className="cc-d3d-field cc-d3d-xyz-cell">
										<span className="cc-d3d-label cc-d3d-xyz-tag">Y</span>
										<input
											type="number"
											className="cc-d3d-input cc-d3d-num-input"
											value={Math.round(selectedCamera.y)}
											onChange={(event) => patchCamera(selectedCamera.id, { y: Number(event.target.value) || 0 })}
										/>
									</label>
								</div>
								<div className="cc-d3d-slider-field">
									<div className="cc-d3d-slider-head">
										<span>{t("studio.d3d.cameraHeight")}</span>
										<span className="cc-d3d-mono">{selectedCamera.height}m</span>
									</div>
									<input
										type="range"
										min={0.2}
										max={6}
										step={0.05}
										value={selectedCamera.height}
										onChange={(event) => patchCamera(selectedCamera.id, { height: Number(event.target.value) })}
									/>
								</div>
								<div className="flex flex-wrap gap-1.5">
									<button
										type="button"
										className="cc-d3d-input"
										onClick={() => {
											updateStage((current) => ({ ...current, activeCameraId: selectedCamera.id }));
											setViewMode("camera");
										}}
									>
										{t("studio.d3d.enterCameraView")}
									</button>
									<button
										type="button"
										className="cc-d3d-input"
										onClick={() => updateStage((current) => ({ ...current, startCameraId: selectedCamera.id }))}
									>
										{t("studio.d3d.setStart")}
									</button>
									<button
										type="button"
										className="cc-d3d-input"
										onClick={() => updateStage((current) => ({ ...current, endCameraId: selectedCamera.id }))}
									>
										{t("studio.d3d.setEnd")}
									</button>
									<button
										type="button"
										className="cc-d3d-btn cc-d3d-btn-sm text-destructive"
										onClick={() => deleteCamera(selectedCamera.id)}
									>
										{t("studio.d3d.remove")}
									</button>
								</div>
							</div>
						) : (
							<div className="cc-d3d-empty-inspector"><span className="cc-d3d-empty-title">{t("studio.d3d.inspectorEmpty")}</span></div>
						)}
					</div>
				</aside>
			</div>
		{modelCodeOpen ? (
				<div className="cc-d3d-model-dialog" data-testid="d3d-model-dialog">
					<div
						className="cc-d3d-model-dialog-panel"
						role="dialog"
						aria-modal="true"
						aria-label={t("studio.d3d.scultaTitle")}
					>
						<header className="cc-d3d-model-dialog-head">
							<div className="cc-d3d-model-dialog-head-main">
								<span className="cc-d3d-model-dialog-brand" aria-hidden="true">
									<span className="icon-[lucide--box] block size-4" />
								</span>
								<div className="cc-d3d-model-dialog-heading">
									<h2 className="cc-d3d-model-dialog-title">{t("studio.d3d.scultaTitle")}</h2>
									<p className="cc-d3d-model-dialog-hint">{t("studio.d3d.scultaHint")}</p>
								</div>
							</div>
							<button
								type="button"
								className="cc-d3d-model-dialog-close"
								aria-label={t("action.close")}
								onClick={() => setModelCodeOpen(false)}
							>
								<span className="icon-[lucide--x] block size-4" aria-hidden="true" />
							</button>
						</header>
						<div className="cc-d3d-model-dialog-body">
							<section className="cc-d3d-model-dialog-workbench">
								<div className="cc-d3d-model-dialog-block-head">
									<span className="cc-d3d-section-label">{t("studio.d3d.scultaPresets")}</span>
								</div>
								<div className="cc-d3d-model-dialog-presets">
									{MODELING_PRESETS.map((preset) => {
										const active = (modelCode ?? "").trim() === preset.code.trim();
										return (
											<button
												key={preset.id}
												type="button"
												className={`cc-d3d-model-preset${active ? " active" : ""}`}
												aria-pressed={active}
												data-testid={`d3d-model-preset-${preset.id}`}
												onClick={() => {
													setModelCode(preset.code);
													setModelingResult(null);
													setModelingError(null);
												}}
											>
												<span className="cc-d3d-model-preset-name">{t(preset.labelKey)}</span>
												<span className="cc-d3d-model-preset-hint">{t(preset.hintKey)}</span>
											</button>
										);
									})}
								</div>
								<div className="cc-d3d-model-dialog-editor">
									<div className="cc-d3d-model-dialog-block-head">
										<span className="cc-d3d-section-label">{t("studio.d3d.modelCode")}</span>
										<button
											type="button"
											className="cc-d3d-model-dialog-copy"
											onClick={() => {
												const code = modelCode ?? "";
												void navigator.clipboard
													?.writeText(code)
													.then(() => setMessage(t("studio.d3d.codeCopied")))
													.catch(() => setMessage(t("studio.d3d.copyFailed")));
											}}
										>
											<span className="icon-[lucide--copy] block size-3" aria-hidden="true" />
											{t("studio.d3d.copyCode")}
										</button>
									</div>
									<textarea
										className="cc-d3d-model-dialog-textarea font-mono"
										data-testid="d3d-model-textarea"
										value={modelCode ?? ""}
										onChange={(event) => {
											setModelCode(event.target.value);
											setModelingResult(null);
											setModelingError(null);
										}}
										spellCheck={false}
									/>
									{modelingError ? (
										<p className="cc-d3d-model-dialog-error" role="alert" data-testid="d3d-model-error">
											{modelingError}
										</p>
									) : null}
								</div>
							</section>
							<section className="cc-d3d-model-dialog-preview">
								<div className="cc-d3d-model-dialog-block-head">
									<span className="cc-d3d-section-label">{t("studio.d3d.scultaPreview")}</span>
								</div>
								{modelingResult ? (
									<div className="cc-d3d-model-dialog-result" data-testid="d3d-model-result">
										{modelingResult.quad ||
										Object.values(modelingResult.views).some((view) => Boolean(view)) ? (
											<div className="cc-d3d-model-dialog-views">
												{(modelingResult.quad
													? [{ key: "quad", label: t("studio.d3d.scultaViews"), src: modelingResult.quad }]
													: (Object.entries(modelingResult.views) as Array<[string, string | undefined]>)
															.filter((entry): entry is [string, string] => Boolean(entry[1]))
															.map(([view, src]) => ({ key: view, label: view, src }))
												).map((view) => (
													<figure key={view.key} className="cc-d3d-model-dialog-view">
														<img src={view.src} alt={view.label} />
														<figcaption>{view.label}</figcaption>
													</figure>
												))}
											</div>
										) : (
											<div className="cc-d3d-muted-note">{t("studio.d3d.scultaNoPreview")}</div>
										)}
										<div className="cc-d3d-model-dialog-stats">
											{t("studio.d3d.scultaBuilt", {
												meshes: modelingResult.stats.meshes,
												triangles: modelingResult.stats.triangles,
											})}
										</div>
									</div>
								) : (
									<div className="cc-d3d-model-dialog-empty">
										<span className="cc-d3d-model-dialog-empty-icon icon-[lucide--box] block size-6" aria-hidden="true" />
										<span className="cc-d3d-model-dialog-empty-title">{t("studio.d3d.scultaPreviewEmpty")}</span>
									</div>
								)}
							</section>
						</div>
						<footer className="cc-d3d-model-dialog-actions">
							<div className="cc-d3d-model-dialog-actions-meta">
								<button
									type="button"
									className="cc-d3d-btn"
									disabled={modelingBusy}
									data-testid="d3d-model-download"
									onClick={() => void downloadModelGlb()}
								>
									<span className="icon-[lucide--download] block size-3" aria-hidden="true" />
									{t("studio.d3d.scultaDownload")}
								</button>
								{onSyncCameras ? (
									<button
										type="button"
										className="cc-d3d-btn"
										disabled={!modelingResult || modelingBusy}
										data-testid="d3d-model-add-views"
										onClick={() => void addModelingViewsToCanvas()}
									>
										<span className="icon-[lucide--images] block size-3" aria-hidden="true" />
										{t("studio.d3d.scultaAddToCanvas")}
									</button>
								) : null}
							</div>
							<div className="cc-d3d-model-dialog-actions-primary">
								<button
									type="button"
									className="cc-d3d-btn"
									disabled={modelingBusy}
									data-testid="d3d-model-build"
									onClick={() => void previewModelingCode()}
								>
									<span
										className={`${modelingBusy ? "icon-[lucide--loader-circle] animate-spin" : "icon-[lucide--play]"} block size-3`}
										aria-hidden="true"
									/>
									{modelingBusy ? t("studio.d3d.scultaBuilding") : t("studio.d3d.scultaBuild")}
								</button>
								<button
									type="button"
									className="cc-d3d-header-btn-primary"
									disabled={modelingBusy}
									data-testid="d3d-model-apply"
									onClick={() => void applyModelingCode()}
								>
									{t("studio.d3d.scultaApply")}
								</button>
							</div>
						</footer>
					</div>
				</div>			) : null}

		</div>

	);
}

