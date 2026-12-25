import { useTranslation } from "@astravia-org/plugin-sdk";
import { useEffect, useMemo, useRef, useState } from "react";
import {
	Director3DViewport3D,
	type Director3DViewportHandle,
	type Imported3DModel,
} from "./Director3DViewport3D";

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

const MODELING_PRESETS = [
	{ id: "lamp", label: "路灯", hint: "圆柱 + 球体灯头", code: `export default {
  name: "street-lamp",
  parts: [
    { type: "cylinder", radius: 6, height: 240, x: 0, y: 120, z: 0 },
    { type: "sphere", radius: 26, x: 0, y: 250, z: 0 }
  ]
};` },
	{ id: "pavilion", label: "凉亭", hint: "台基 + 立柱 + 屋顶", code: `export default {
  name: "pavilion",
  parts: [
    { type: "box", size: [240, 12, 240], x: 0, y: 6, z: 0 },
    { type: "box", size: [200, 10, 200], x: 0, y: 210, z: 0 }
  ]
};` },
	{ id: "room", label: "室内空间", hint: "地面 + 三面墙 + 顶灯", code: `export default {
  name: "interior-room",
  parts: [
    { type: "box", size: [600, 10, 480], x: 0, y: 0, z: 0 },
    { type: "box", size: [600, 280, 10], x: 0, y: 140, z: -240 },
    { type: "sphere", radius: 12, x: 0, y: 270, z: 0 }
  ]
};` },
	{ id: "pedestal", label: "展示台", hint: "阶梯底座 + 顶部圆台", code: `export default {
  name: "pedestal",
  parts: [
    { type: "box", size: [160, 20, 160], x: 0, y: 10, z: 0 },
    { type: "cylinder", radius: 60, height: 60, x: 0, y: 50, z: 0 }
  ]
};` },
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
	const [modelCode, setModelCode] = useState<string | null>(null);
	const [modelCodeOpen, setModelCodeOpen] = useState(initialModelCodeOpen);
	const [promptDraft, setPromptDraft] = useState<string | null>(null);
	const [modelCodeBusy, setModelCodeBusy] = useState(false);
	const autoSyncDoneRef = useRef(false);
	const [recordingVideo, setRecordingVideo] = useState(false);
	const [modelAssets, setModelAssets] = useState<Record<string, Imported3DModel>>({});
	const viewportRef = useRef<Director3DViewportHandle>(null);
	const modelInputRef = useRef<HTMLInputElement>(null);
	const backdropInputRef = useRef<HTMLInputElement>(null);

	const activeCamera = stage.cameras.find((camera) => camera.id === stage.activeCameraId) ?? stage.cameras[0];
	const startCamera = stage.cameras.find((camera) => camera.id === stage.startCameraId) ?? stage.cameras[0];
	const endCamera = stage.cameras.find((camera) => camera.id === stage.endCameraId) ?? stage.cameras.at(-1);
	const selectedActor = stage.actors.find((actor) => actor.id === selectedActorId) ?? null;
	const selectedProp = stage.props.find((prop) => prop.id === selectedPropId) ?? null;
	const selectedCamera = stage.cameras.find((camera) => camera.id === selectedCameraId) ?? activeCamera ?? null;
	const frame = cameraFrame(activeCamera);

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

	const buildModelingCode = (): string => {
		const code = [
			"// 3D stage scene generated from the director workbench",
			`const stage = ${JSON.stringify({ actors: stage.actors, props: stage.props, cameras: stage.cameras, lighting: { mood: stage.lightMood, keyLightAngle: stage.keyLightAngle, ambientIntensity: stage.ambientIntensity } }, null, 2)};`,
			"// Each actor is a mannequin root at (x, 0, z) with yaw, scale and pose parameters.",
			"// Each prop is a procedural mesh box/sphere placed on the ground plane.",
			"// Each camera maps to a PerspectiveCamera with focal length in mm and aspect ratio.",
			"export default stage;",
		].join("\n\n");
		setModelCode(code);
		return code;
	};

	const applyModelingCode = () => {
		const raw = (modelCode ?? "").trim();
		const jsonStart = raw.indexOf("{");
		const jsonEnd = raw.lastIndexOf("}");
		if (jsonStart < 0 || jsonEnd <= jsonStart) {
			setMessage(t("studio.d3d.scultaInvalid"));
			return;
		}
		try {
			const parsed: unknown = JSON.parse(raw.slice(jsonStart, jsonEnd + 1));
			const record = parsed && typeof parsed === "object" ? (parsed as { name?: unknown; parts?: unknown }) : null;
			const parts = Array.isArray(record?.parts) ? record.parts : [];
			if (parts.length === 0) {
				// The built-in "modeling code" export is a stage snapshot (actors/props/cameras/lighting);
				// accept it back so applying the dialog's default code actually updates the scene.
				const snapshot = stageSnapshotFromCode(parsed);
				if (!snapshot) {
					setMessage(t("studio.d3d.scultaInvalid"));
					return;
				}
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
						endCameraId: cameraIds.has(current.endCameraId) ? current.endCameraId : (nextCameras.at(-1)?.id ?? fallbackCameraId),
					};
				});
				setSelectedActorId(snapshot.actors?.[0]?.id ?? null);
				setSelectedPropId(null);
				setSelectedCameraId(snapshot.cameras?.[0]?.id ?? activeCamera?.id ?? null);
				setModelCodeOpen(false);
				setMessage(t("studio.d3d.scultaApplied"));
				return;
			}
			const modelName = typeof record?.name === "string" && record.name.trim() ? record.name.trim() : "sculta";
			const nextProps: StageProp[] = parts.map((item, index) => {
				const part = item && typeof item === "object" ? (item as { type?: unknown; x?: unknown; z?: unknown }) : {};
				const type = typeof part.type === "string" ? part.type : "box";
				const kind: StageProp["kind"] = type === "cylinder" ? "pillar" : type === "sphere" ? "sphere" : "box";
				const rawX = typeof part.x === "number" ? part.x : 0;
				const rawZ = typeof part.z === "number" ? part.z : 0;
				return {
					id: makeId("prop"),
					name: `${modelName}-${index + 1}`,
					kind,
					x: Math.min(90, Math.max(10, 50 + rawX / 10)),
					y: Math.min(80, Math.max(20, 50 + rawZ / 12)),
					scale: 1,
					color: PROP_COLORS[index % PROP_COLORS.length]!,
					visible: true,
				};
			});
			updateStage((current) => ({ ...current, props: nextProps }));
			setSelectedPropId(null);
			setModelCodeOpen(false);
			setMessage(t("studio.d3d.scultaApplied"));
		} catch {
			setMessage(t("studio.d3d.scultaInvalid"));
		}
	};

	useEffect(() => {
		if (modelCodeOpen && !modelCode) buildModelingCode();
	}, [modelCodeOpen]);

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
				const linked = await onSyncCameras(captures, stage);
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
	const previewFrame = cameraFrame(previewCamera);
	const promptValue = promptDraft ?? buildPrompt();

	return (
		<div className="otv-d3d-root flex h-full min-h-0 flex-col">
			<header className="otv-d3d-header">
				<div className="otv-d3d-header-left">
					<button type="button" className="otv-d3d-header-btn" onClick={onClose}>
						{t("studio.nav.backToCanvas")}
					</button>
					<h1 className="otv-d3d-title m-0">{t("connectionMenu.item.studio3d")}</h1>
				</div>
				<div className="otv-d3d-header-center">
					<button
						type="button"
						aria-label={t("action.undo")}
						title={t("action.undo")}
						disabled={history.past.length === 0}
						className="otv-d3d-header-btn otv-d3d-header-btn-icon"
						onClick={undo}
					>
						<span className="icon-[lucide--undo-2] block size-4" aria-hidden="true" />
					</button>
					<button
						type="button"
						aria-label={t("action.redo")}
						title={t("action.redo")}
						disabled={history.future.length === 0}
						className="otv-d3d-header-btn otv-d3d-header-btn-icon"
						onClick={redo}
					>
						<span className="icon-[lucide--redo-2] block size-4" aria-hidden="true" />
					</button>
					<div className="otv-d3d-segmented">
						<button
							type="button"
							aria-pressed={viewMode === "director"}
							className={`otv-d3d-seg-btn${viewMode === "director" ? " active" : ""}`}
							onClick={() => setViewMode("director")}
						>
							{t("studio.d3d.view.director")}
						</button>
						<button
							type="button"
							aria-pressed={viewMode === "camera"}
							className={`otv-d3d-seg-btn${viewMode === "camera" ? " active" : ""}`}
							onClick={() => setViewMode("camera")}
						>
							{t("studio.d3d.view.camera")}
						</button>
					</div>
					<select
						aria-label={t("studio.d3d.activeCamera")}
						className="otv-d3d-header-select"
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
				<div className="otv-d3d-header-right">
					<button type="button" className="otv-d3d-header-btn" onClick={syncAllCameras}>
						{t("studio.d3d.syncCameras")}
					</button>
					<button type="button" className="otv-d3d-header-btn" onClick={recordMove}>
						{previewing ? t("studio.d3d.recording") : t("studio.d3d.recordMove")}
					</button>
					<button type="button" className="otv-d3d-header-btn" onClick={() => captureSnapshot()}>
						{t("studio.d3d.capture")}
					</button>
				</div>
			</header>

			<nav className="otv-d3d-rail" aria-label={t("studio.d3d.inspector")}>
				{tabs.map((tab) => (
					<button
						key={tab.id}
						type="button"
						aria-pressed={leftTab === tab.id}
						className={`otv-d3d-rail-btn${leftTab === tab.id ? " active" : ""}`}
						data-testid={`d3d-rail-${tab.id}`}
						onClick={() => setLeftTab(tab.id)}
					>
						<span className={`otv-d3d-rail-icon ${tab.icon} block size-3.5`} aria-hidden="true" />
						<span className="otv-d3d-rail-label">{t(tab.labelKey)}</span>
					</button>
				))}
			</nav>
			<div className="otv-d3d-body">
				<aside className="otv-d3d-left-drawer">
					<div className="otv-d3d-panel-scroll min-h-0 flex-1 overflow-y-auto">
						{leftTab === "scene" ? (
							<div className="flex flex-col gap-2">
								<div className="otv-d3d-search-box">
									<span className="icon-[lucide--search] block size-3.5 shrink-0" aria-hidden="true" />
									<input
										type="text"
										className="otv-d3d-input-bare"
										placeholder={t("studio.d3d.searchHierarchy")}
										value={search}
										onChange={(event) => setSearch(event.target.value)}
									/>
								</div>
								<div className="otv-d3d-section-label">
									{t("studio.d3d.presets")}
								</div>
								<div className="flex flex-col gap-1">
									{SCENE_PRESETS.map((preset) => (
										<button
											key={preset.id}
											type="button"
											className="otv-d3d-btn otv-d3d-btn-sm text-left"
											onClick={() => applyPreset(preset)}
										>
											{t(preset.nameKey)}
										</button>
									))}
								</div>
								<div className="otv-d3d-tree-group">
									<div className="otv-d3d-tree-group-title">
										<span>{t("studio.d3d.actorsGroup")} ({filteredActors.length})</span>
									</div>
									{filteredActors.map((actor) => (
										<div
											key={actor.id}
											className={`otv-d3d-tree-row${selectedActorId === actor.id ? " active" : ""}`}
										>
											<button
												type="button"
												className="otv-d3d-tree-select"
												onClick={() => {
													setSelectedActorId(actor.id);
													setSelectedPropId(null);
												}}
											>
												<span className="size-2 shrink-0 rounded-full" style={{ background: actor.color }} />
												<span className="otv-d3d-tree-label">{actor.name}</span>
											</button>
											<span className="otv-d3d-mono text-[10px] shrink-0">
												{t(`studio.d3d.pose.${actor.pose}`)}
											</span>
										</div>
									))}
								</div>
								<div className="otv-d3d-tree-group">
									<div className="otv-d3d-tree-group-title">
										<span>{t("studio.d3d.propsGroup")} ({filteredProps.length})</span>
									</div>
									{filteredProps.map((prop) => (
										<div
											key={prop.id}
											className={`otv-d3d-tree-row${selectedPropId === prop.id ? " active" : ""}`}
										>
											<button
												type="button"
												className="otv-d3d-tree-select"
												onClick={() => {
													setSelectedPropId(prop.id);
													setSelectedActorId(null);
												}}
											>
												<span className="size-2 shrink-0 rounded-sm" style={{ background: prop.color }} />
												<span className="otv-d3d-tree-label">{prop.name}</span>
											</button>
										</div>
									))}
								</div>
								<div className="otv-d3d-tree-group">
									<div className="otv-d3d-tree-group-title">
										<span>{t("studio.d3d.camerasGroup")} ({filteredCameras.length})</span>
									</div>
									{filteredCameras.map((camera) => (
										<div
											key={camera.id}
											className={`otv-d3d-tree-row${activeCamera?.id === camera.id ? " active" : ""}`}
										>
											<button
												type="button"
												className="otv-d3d-tree-select"
												onClick={() => {
													updateStage((current) => ({ ...current, activeCameraId: camera.id }));
													setSelectedActorId(null);
													setSelectedPropId(null);
													setSelectedCameraId(camera.id);
												}}
											>
												<span className="icon-[lucide--video] block size-3.5 shrink-0" aria-hidden="true" />
												<span className="otv-d3d-tree-label">{camera.label}</span>
											</button>
											<span className="otv-d3d-mono text-[10px] shrink-0">{camera.focal}mm</span>
										</div>
									))}
								</div>
							</div>
						) : null}

						{leftTab === "actors" ? (
							<div className="otv-d3d-card-list flex flex-col gap-2.5">
								<button
									type="button"
									className="otv-d3d-btn"
									onClick={addActor}
								>
									+ {t("studio.d3d.addActor")}
								</button>
								<div className="otv-d3d-section-label">
									{t("studio.d3d.formations")}
								</div>
								<div className="grid grid-cols-2 gap-1.5">
									{(["ots", "chase", "standoff", "trio"] as const).map((formation) => (
										<button
											key={formation}
											type="button"
											className="otv-d3d-btn otv-d3d-btn-sm"
											onClick={() => applyFormation(formation)}
										>
											{t(`studio.d3d.formation.${formation}`)}
										</button>
									))}
								</div>
								<div className="otv-d3d-tree-group">
									<div className="otv-d3d-tree-group-title">
										<span>{t("studio.d3d.stageActors")}</span>
									</div>
									{stage.actors.map((actor) => (
										<div
											key={actor.id}
											className={`otv-d3d-tree-row${selectedActorId === actor.id ? " active" : ""}`}
										>
											<button
												type="button"
												className="otv-d3d-tree-select"
												onClick={() => {
													setSelectedActorId(actor.id);
													setSelectedPropId(null);
												}}
											>
												<span className="size-2 shrink-0 rounded-full" style={{ background: actor.color }} />
												<span className="otv-d3d-tree-label">{actor.name}</span>
											</button>
											<span className="otv-d3d-mono text-[10px] shrink-0">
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
							<div className="otv-d3d-card-list flex flex-col gap-2.5">
								<button
									type="button"
									className="otv-d3d-btn"
									onClick={addCamera}
								>
									+ {t("studio.d3d.addCamera")}
								</button>
								<div className="otv-d3d-section-label">
									{t("studio.d3d.lensPresets")}
								</div>
								<div className="flex flex-wrap gap-1.5">
									{FOCAL_PRESETS.map((focal) => (
										<button
											key={focal}
											type="button"
											aria-pressed={activeCamera?.focal === focal}
											className={`otv-d3d-btn otv-d3d-btn-sm ${
												activeCamera?.focal === focal ? "text-primary" : "text-muted-foreground"
											}`}
											onClick={() => activeCamera && patchCamera(activeCamera.id, { focal })}
										>
											{focal}mm
										</button>
									))}
								</div>
								<div className="otv-d3d-section-label">
									{t("studio.d3d.cameraMove")}
								</div>
								<div className="otv-d3d-ab-row">
									<label className="otv-d3d-field flex-1 min-w-0">
										<span className="otv-d3d-label">{t("studio.d3d.startCamera")}</span>
										<select
											className="otv-d3d-input"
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
									<label className="otv-d3d-field flex-1 min-w-0">
										<span className="otv-d3d-label">{t("studio.d3d.endCamera")}</span>
										<select
											className="otv-d3d-input"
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
									className="otv-d3d-btn"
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
									className="otv-d3d-btn disabled:opacity-50"
									onClick={() => void recordWhiteModelVideo()}
								>
									{recordingVideo ? t("studio.d3d.recordingVideo") : t("studio.d3d.recordVideo")}
								</button>
							</div>
						) : null}

						{leftTab === "props" ? (
							<div className="otv-d3d-card-list flex flex-col gap-2.5">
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
										className="otv-d3d-btn flex-1"
										onClick={() => modelInputRef.current?.click()}
									>
										{t("studio.d3d.uploadModel")}
									</button>
									<button
										type="button"
										className="otv-d3d-btn"
										onClick={() => {
											buildModelingCode();
											setModelCodeOpen(true);
										}}
									>
										{t("studio.d3d.modelCode")}
									</button>
								</div>
								{modelCode ? (
									<div className="otv-d3d-item-card flex-col items-stretch">
										<pre className="m-0 max-h-48 overflow-auto whitespace-pre-wrap text-[10px] leading-relaxed">{modelCode}</pre>
										<div className="flex gap-1.5">
											<button
												type="button"
												className="otv-d3d-btn otv-d3d-btn-sm flex-1"
												onClick={() => {
													void navigator.clipboard?.writeText(modelCode).then(() => setMessage(t("studio.d3d.codeCopied"))).catch(() => setMessage(t("studio.d3d.copyFailed")));
												}}
											>
												{t("studio.d3d.copyCode")}
											</button>
											<button
												type="button"
												className="otv-d3d-btn otv-d3d-btn-sm"
												onClick={() => setModelCode(null)}
											>
												×
											</button>
										</div>
									</div>
								) : null}
								<div className="otv-d3d-section-label">
									{t("studio.d3d.propPalette")}
								</div>
								<div className="grid grid-cols-2 gap-1.5">
									{PROP_KINDS.map((kind) => (
										<button
											key={kind}
											type="button"
											className="otv-d3d-btn otv-d3d-btn-sm"
											onClick={() => addProp(kind)}
										>
											{t(`studio.d3d.prop.${kind}`)}
										</button>
									))}
								</div>
								<div className="otv-d3d-tree-group">
									<div className="otv-d3d-tree-group-title">
										<span>{t("studio.d3d.propsGroup")} ({stage.props.length})</span>
									</div>
									{stage.props.map((prop) => (
										<div key={prop.id} className="otv-d3d-tree-row">
											<button
												type="button"
												className="otv-d3d-tree-select"
												onClick={() => {
													setSelectedPropId(prop.id);
													setSelectedActorId(null);
												}}
											>
												<span className="size-2 shrink-0 rounded-sm" style={{ background: prop.color }} />
												<span className="otv-d3d-tree-label">{prop.name}</span>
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
								<div className="otv-d3d-section-label">
									{t("studio.d3d.lightingMood")}
								</div>
								<div className="otv-d3d-card-list grid grid-cols-2 gap-1.5">
									{LIGHT_MOODS.map((mood) => (
										<button
											key={mood}
											type="button"
											aria-pressed={stage.lightMood === mood}
											className={`otv-d3d-item-card${stage.lightMood === mood ? " active" : ""}`}
											onClick={() => updateStage((current) => ({ ...current, lightMood: mood }))}
										>
											<span className="otv-d3d-item-card-title">{t(`studio.d3d.mood.${mood}`)}</span>
										</button>
									))}
								</div>
								<div className="otv-d3d-slider-field">
									<div className="otv-d3d-slider-head">
										<span>{t("studio.d3d.keyLight")}</span>
										<span className="otv-d3d-mono">{Math.round(stage.keyLightAngle)}°</span>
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
								<div className="otv-d3d-slider-field">
									<div className="otv-d3d-slider-head">
										<span>{t("studio.d3d.ambient")}</span>
										<span className="otv-d3d-mono">{stage.ambientIntensity.toFixed(2)}</span>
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
										className="otv-d3d-btn otv-d3d-btn-sm"
										onClick={() => updateStage((current) => ({ ...current, showGrid: !current.showGrid }))}
									>
										{stage.showGrid ? t("studio.d3d.hideGrid") : t("studio.d3d.showGrid")}
									</button>
									<button
										type="button"
										className="otv-d3d-btn otv-d3d-btn-sm"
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
									className="otv-d3d-btn otv-d3d-btn-sm"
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
							<div className="otv-d3d-snap-grid">
								{snapshots.length === 0 ? (
									<div className="otv-d3d-muted-note">{t("studio.d3d.noSnapshots")}</div>
								) : (
									snapshots.map((snapshot) => (
										<div key={snapshot.id} className="otv-d3d-snap-card">
											<div
												className="otv-d3d-snap-thumb-btn relative flex items-end p-2 text-[10px] font-medium text-white"
												style={{
													background: snapshot.imageUrl ? undefined : MOOD_BACKGROUNDS[stage.lightMood],
												}}
											>
												{snapshot.imageUrl ? (
													<img src={snapshot.imageUrl} alt={snapshot.label} className="otv-d3d-snap-img" />
												) : null}
												<span className="relative rounded bg-black/55 px-1.5 py-0.5">{snapshot.label}</span>
											</div>
											<div className="otv-d3d-snap-meta">
												<span className="otv-d3d-snap-label">{snapshot.label}</span>
											</div>
											<div className="flex items-center gap-1 px-1.5 pb-1.5">
												<button
													type="button"
													className="otv-d3d-btn otv-d3d-btn-sm flex-1"
													onClick={() => {
														onApplyPrompt(t("connectionMenu.item.studio3d"), snapshot.prompt, snapshot.imageUrl);
														onClose();
													}}
												>
													{t("studio.d3d.sendToCanvas")}
												</button>
												<button
													type="button"
													className="otv-d3d-btn otv-d3d-btn-sm"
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

				<main className="otv-d3d-center relative flex min-h-[280px] flex-col bg-[radial-gradient(circle_at_50%_35%,#1e293b_0%,#0b1120_65%,#05070d_100%)]">
					<div className="otv-d3d-viewfinder-layer pointer-events-none absolute inset-0 z-10">
						<div className="otv-d3d-viewfinder-hud" data-testid="d3d-viewfinder-hud">
							<span className="otv-d3d-rec-dot" data-recording={previewing || undefined} aria-hidden="true" />
							<span>
								{activeCamera?.label} · {activeCamera?.focal}mm · {activeCamera?.aspect}
							</span>
							<span className="otv-d3d-hud-sep" aria-hidden="true" />
							<span>{t(`studio.d3d.mood.${stage.lightMood}`)}</span>
						</div>
						<div className="otv-d3d-cinema-gate" aria-hidden="true" />
						{stage.showThirds ? (
							<div className="otv-d3d-thirds-grid" data-testid="d3d-thirds-grid" aria-hidden="true">
								<span className="otv-d3d-thirds-v1" />
								<span className="otv-d3d-thirds-v2" />
								<span className="otv-d3d-thirds-h1" />
								<span className="otv-d3d-thirds-h2" />
							</div>
						) : null}
						<div className="otv-d3d-axis-gizmo" aria-hidden="true">
							<div className="otv-d3d-axis-row">
								<span className="otv-d3d-axis-btn otv-d3d-axis-x">X</span>
								<span className="otv-d3d-axis-btn otv-d3d-axis-y">Y</span>
								<span className="otv-d3d-axis-btn otv-d3d-axis-z">Z</span>
							</div>
						</div>
						<div className="otv-d3d-viewfinder-hint">{t("studio.d3d.viewfinderHint")}</div>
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
									className={`otv-d3d-tool-pill-btn${transformMode === mode ? " active" : ""}`}
									onClick={() => setTransformMode(mode)}
								>
									{t(`studio.d3d.transform.${mode}`)}
								</button>
							))}
							<button
								type="button"
								className="otv-d3d-tool-pill-btn"
								onClick={() => updateStage((current) => ({ ...current, showThirds: !current.showThirds }))}
							>
								{t("studio.d3d.thirdsShort")}
							</button>
							<button
								type="button"
								className="otv-d3d-tool-pill-btn"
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
						<div className="otv-d3d-float-pill pointer-events-none absolute top-3 left-1/2 -translate-x-1/2">
							{message}
						</div>
					) : null}
				<div className="otv-d3d-bottom-dock">
					<div className="otv-d3d-prompt-bar">
						<span className="otv-d3d-prompt-icon icon-[lucide--sparkles]" aria-hidden="true" />
						<textarea
							className="otv-d3d-prompt-input"
							data-testid="d3d-prompt-input"
							rows={2}
							value={promptValue}
							onChange={(event) => setPromptDraft(event.target.value)}
						/>
					</div>
					<button
						type="button"
						className="otv-d3d-btn"
						data-testid="d3d-open-model-code"
						onClick={() => setModelCodeOpen(true)}
					>
						{t("studio.d3d.scultaTitle")}
					</button>
					<button
						type="button"
						className="otv-d3d-header-btn-primary"
						onClick={() => {
							onApplyPrompt(
								t("studio.d3d.nodeName"),
								promptValue,
								captureSceneImage(),
								{
									presetId: stage.presetId,
									prompt: promptValue,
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
								},
								sourceNodeId,
							);
							onClose();
						}}
					>
						{t("studio.d3d.apply")}
					</button>
				</div>
				</main>

				<aside className="otv-d3d-inspector flex min-h-0 flex-col gap-2 overflow-hidden">
					<div className="otv-d3d-inspector-head"><h2 className="otv-d3d-panel-header m-0">{t("studio.d3d.inspector")}</h2></div>
					<div className="otv-d3d-panel-scroll min-h-0 flex-1 overflow-y-auto">
						{selectedActor ? (
							<div className="flex flex-col gap-2 text-xs">
								<label className="otv-d3d-field">
									<span className="otv-d3d-label">{t("studio.d3d.name")}</span>
									<input
										className="otv-d3d-input"
										value={selectedActor.name}
										onChange={(event) => patchActor(selectedActor.id, { name: event.target.value })}
									/>
								</label>
								<div className="grid grid-cols-2 gap-2">
									<label className="otv-d3d-field">
										<span className="otv-d3d-label">X</span>
										<input
											type="number"
											className="otv-d3d-input"
											value={Math.round(selectedActor.x)}
											onChange={(event) => patchActor(selectedActor.id, { x: Number(event.target.value) || 0 })}
										/>
									</label>
									<label className="otv-d3d-field">
										<span className="otv-d3d-label">Y</span>
										<input
											type="number"
											className="otv-d3d-input"
											value={Math.round(selectedActor.y)}
											onChange={(event) => patchActor(selectedActor.id, { y: Number(event.target.value) || 0 })}
										/>
									</label>
								</div>
								<div className="otv-d3d-slider-field">
									<div className="otv-d3d-slider-head">
										<span>{t("studio.d3d.yaw")}</span>
										<span className="otv-d3d-mono">{Math.round(selectedActor.yaw)}°</span>
									</div>
									<input
										type="range"
										min={0}
										max={360}
										value={selectedActor.yaw}
										onChange={(event) => patchActor(selectedActor.id, { yaw: Number(event.target.value) })}
									/>
								</div>
								<div className="otv-d3d-slider-field">
									<div className="otv-d3d-slider-head">
										<span>{t("studio.d3d.scale")}</span>
										<span className="otv-d3d-mono">{selectedActor.scale.toFixed(2)}x</span>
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
								<div className="otv-d3d-field">
									<span className="otv-d3d-label">{t("studio.d3d.actors")}</span>
									<div className="otv-d3d-swatches">
										{ACTOR_COLORS.map((color) => (
											<button
												key={color}
												type="button"
												className={`otv-d3d-swatch-btn${selectedActor.color === color ? " active" : ""}`}
												aria-label={`Color ${color}`}
												aria-pressed={selectedActor.color === color}
												onClick={() => patchActor(selectedActor.id, { color })}
											>
												<svg viewBox="0 0 18 18" className="otv-d3d-swatch-svg" aria-hidden="true">
													<circle cx="9" cy="9" r="7" fill={color} />
												</svg>
											</button>
										))}
									</div>
								</div>
								<div className="otv-d3d-section-label">{t("studio.d3d.posePresets")}</div>
								<div className="flex flex-wrap gap-1">
									{POSE_PRESETS.map((pose) => (
										<button
											key={pose}
											type="button"
											aria-pressed={selectedActor.pose === pose}
											className={`otv-d3d-btn otv-d3d-btn-sm ${
												selectedActor.pose === pose ? "text-primary" : "text-muted-foreground"
											}`}
											onClick={() => patchActor(selectedActor.id, { pose })}
										>
											{t(`studio.d3d.pose.${pose}`)}
										</button>
									))}
								</div>
								<div className="otv-d3d-section-label">{t("studio.d3d.jointTuning")}</div>
								<div className="otv-d3d-slider-field">
									<div className="otv-d3d-slider-head">
										<span>{t("studio.d3d.headTurn")}</span>
										<span className="otv-d3d-mono">{Math.round(selectedActor.headTurn ?? 0)}°</span>
									</div>
									<input
										type="range"
										min={-60}
										max={60}
										value={selectedActor.headTurn ?? 0}
										onChange={(event) => patchActor(selectedActor.id, { headTurn: Number(event.target.value) })}
									/>
								</div>
								<div className="otv-d3d-slider-field">
									<div className="otv-d3d-slider-head">
										<span>{t("studio.d3d.armRaise")}</span>
										<span className="otv-d3d-mono">{(selectedActor.armRaise ?? 0).toFixed(1)}</span>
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
								<div className="otv-d3d-slider-field">
									<div className="otv-d3d-slider-head">
										<span>{t("studio.d3d.lean")}</span>
										<span className="otv-d3d-mono">{Math.round(selectedActor.lean ?? 0)}°</span>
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
									className="otv-d3d-btn otv-d3d-btn-sm"
									onClick={() => patchActor(selectedActor.id, { headTurn: 0, armRaise: 0, lean: 0 })}
								>
									{t("studio.d3d.resetJoints")}
								</button>
								<div className="flex gap-1.5">
									<button
										type="button"
										className="otv-d3d-btn flex-1"
										onClick={() => patchActor(selectedActor.id, { visible: !selectedActor.visible })}
									>
										{selectedActor.visible ? t("studio.d3d.hide") : t("studio.d3d.show")}
									</button>
									<button
										type="button"
										className="otv-d3d-btn otv-d3d-btn-sm flex-1 text-destructive"
										onClick={() => deleteActor(selectedActor.id)}
									>
										{t("studio.d3d.remove")}
									</button>
								</div>
							</div>
						) : selectedProp ? (
							<div className="flex flex-col gap-2 text-xs">
								<label className="otv-d3d-field">
									<span className="otv-d3d-label">{t("studio.d3d.name")}</span>
									<input
										className="otv-d3d-input"
										value={selectedProp.name}
										onChange={(event) => patchProp(selectedProp.id, { name: event.target.value })}
									/>
								</label>
								<div className="grid grid-cols-2 gap-2">
									<label className="otv-d3d-field">
										<span className="otv-d3d-label">X</span>
										<input
											type="number"
											className="otv-d3d-input"
											value={Math.round(selectedProp.x)}
											onChange={(event) => patchProp(selectedProp.id, { x: Number(event.target.value) || 0 })}
										/>
									</label>
									<label className="otv-d3d-field">
										<span className="otv-d3d-label">Y</span>
										<input
											type="number"
											className="otv-d3d-input"
											value={Math.round(selectedProp.y)}
											onChange={(event) => patchProp(selectedProp.id, { y: Number(event.target.value) || 0 })}
										/>
									</label>
								</div>
								<div className="otv-d3d-slider-field">
									<div className="otv-d3d-slider-head">
										<span>{t("studio.d3d.scale")}</span>
										<span className="otv-d3d-mono">{selectedProp.scale.toFixed(2)}x</span>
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
								<div className="otv-d3d-field">
									<span className="otv-d3d-label">{t("studio.d3d.propsGroup")}</span>
									<div className="otv-d3d-swatches">
										{PROP_COLORS.map((color) => (
											<button
												key={color}
												type="button"
												className={`otv-d3d-swatch-btn${selectedProp.color === color ? " active" : ""}`}
												aria-label={`Prop color ${color}`}
												aria-pressed={selectedProp.color === color}
												onClick={() => patchProp(selectedProp.id, { color })}
											>
												<svg viewBox="0 0 18 18" className="otv-d3d-swatch-svg" aria-hidden="true">
													<circle cx="9" cy="9" r="7" fill={color} />
												</svg>
											</button>
										))}
									</div>
								</div>
								<div className="flex gap-1.5">
									<button
										type="button"
										className="otv-d3d-btn flex-1"
										onClick={() => {
											const id = makeId("prop");
											updateStage((current) => ({
												...current,
												props: [...current.props, { ...selectedProp, id, x: selectedProp.x + 4, y: selectedProp.y + 4 }],
											}));
										}}
									>
										{t("studio.d3d.duplicate")}
									</button>
									<button
										type="button"
										className="otv-d3d-btn otv-d3d-btn-sm flex-1 text-destructive"
										onClick={() => deleteProp(selectedProp.id)}
									>
										{t("studio.d3d.remove")}
									</button>
								</div>
							</div>
						) : selectedCamera ? (
							<div className="flex flex-col gap-2 text-xs">
								<label className="otv-d3d-field">
									<span className="otv-d3d-label">{t("studio.d3d.cameraLabel")}</span>
									<input
										className="otv-d3d-input"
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
											className={`otv-d3d-btn otv-d3d-btn-sm ${
												selectedCamera.aspect === aspect ? "text-primary" : "text-muted-foreground"
											}`}
											onClick={() => patchCamera(selectedCamera.id, { aspect })}
										>
											{aspect}
										</button>
									))}
								</div>
								<div className="otv-d3d-slider-field">
									<div className="otv-d3d-slider-head">
										<span>{t("studio.d3d.focal")}</span>
										<span className="otv-d3d-mono">{selectedCamera.focal}mm</span>
									</div>
									<input
										type="range"
										min={14}
										max={200}
										value={selectedCamera.focal}
										onChange={(event) => patchCamera(selectedCamera.id, { focal: Number(event.target.value) })}
									/>
								</div>
								<div className="otv-d3d-xyz-grid grid grid-cols-2 gap-2">
									<label className="otv-d3d-field otv-d3d-xyz-cell">
										<span className="otv-d3d-label otv-d3d-xyz-tag">X</span>
										<input
											type="number"
											className="otv-d3d-input otv-d3d-num-input"
											value={Math.round(selectedCamera.x)}
											onChange={(event) => patchCamera(selectedCamera.id, { x: Number(event.target.value) || 0 })}
										/>
									</label>
									<label className="otv-d3d-field otv-d3d-xyz-cell">
										<span className="otv-d3d-label otv-d3d-xyz-tag">Y</span>
										<input
											type="number"
											className="otv-d3d-input otv-d3d-num-input"
											value={Math.round(selectedCamera.y)}
											onChange={(event) => patchCamera(selectedCamera.id, { y: Number(event.target.value) || 0 })}
										/>
									</label>
								</div>
								<div className="otv-d3d-slider-field">
									<div className="otv-d3d-slider-head">
										<span>{t("studio.d3d.cameraHeight")}</span>
										<span className="otv-d3d-mono">{selectedCamera.height}m</span>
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
										className="otv-d3d-input"
										onClick={() => {
											updateStage((current) => ({ ...current, activeCameraId: selectedCamera.id }));
											setViewMode("camera");
										}}
									>
										{t("studio.d3d.enterCameraView")}
									</button>
									<button
										type="button"
										className="otv-d3d-input"
										onClick={() => updateStage((current) => ({ ...current, startCameraId: selectedCamera.id }))}
									>
										{t("studio.d3d.setStart")}
									</button>
									<button
										type="button"
										className="otv-d3d-input"
										onClick={() => updateStage((current) => ({ ...current, endCameraId: selectedCamera.id }))}
									>
										{t("studio.d3d.setEnd")}
									</button>
									<button
										type="button"
										className="otv-d3d-btn otv-d3d-btn-sm text-destructive"
										onClick={() => deleteCamera(selectedCamera.id)}
									>
										{t("studio.d3d.remove")}
									</button>
								</div>
							</div>
						) : (
							<div className="otv-d3d-empty-inspector"><span className="otv-d3d-empty-title">{t("studio.d3d.inspectorEmpty")}</span></div>
						)}
					</div>
				</aside>
			</div>
		{modelCodeOpen ? (
				<div className="otv-d3d-model-dialog" data-testid="d3d-model-dialog">
					<div className="otv-d3d-model-dialog-panel">
						<div className="otv-d3d-model-dialog-head">
							<div>
								<div className="font-semibold">{t("studio.d3d.scultaTitle")}</div>
								<div className="otv-d3d-muted-note">{t("studio.d3d.scultaHint")}</div>
							</div>
							<button
								type="button"
								className="otv-d3d-btn otv-d3d-btn-sm"
								aria-label={t("action.close")}
								onClick={() => setModelCodeOpen(false)}
							>
								×
							</button>
						</div>
						<div className="otv-d3d-model-dialog-body">
							<div className="otv-d3d-model-dialog-presets">
								<div className="otv-d3d-section-label">{t("studio.d3d.scultaPresets")}</div>
								{MODELING_PRESETS.map((preset) => (
									<button
										key={preset.id}
										type="button"
										className="otv-d3d-btn otv-d3d-btn-sm text-left"
										onClick={() => setModelCode(preset.code)}
									>
										<div className="font-medium">{preset.label}</div>
										<div className="otv-d3d-muted-note">{preset.hint}</div>
									</button>
								))}
							</div>
							<textarea
								className="otv-d3d-model-dialog-textarea font-mono"
								data-testid="d3d-model-textarea"
								value={modelCode ?? ""}
								onChange={(event) => setModelCode(event.target.value)}
								spellCheck={false}
							/>
						</div>
						<div className="otv-d3d-model-dialog-actions">
							<button
								type="button"
								className="otv-d3d-btn"
								onClick={() => {
									const code = modelCode ?? buildModelingCode();
									void navigator.clipboard
										?.writeText(code)
										.then(() => setMessage(t("studio.d3d.codeCopied")))
										.catch(() => setMessage(t("studio.d3d.copyFailed")));
								}}
							>
								{t("studio.d3d.copyCode")}
							</button>
							<button
								type="button"
								className="otv-d3d-header-btn-primary"
								onClick={applyModelingCode}
							>
								{t("studio.d3d.scultaApply")}
							</button>
						</div>
					</div>
				</div>
			) : null}

		</div>

	);
}

