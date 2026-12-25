import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import * as THREE from "three";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import type { StageActor, StageCamera, StageProp, StageState } from "./Director3DWorkbench";

export interface Imported3DModel {
	readonly name: string;
	readonly format: "glb" | "gltf" | "obj";
	readonly data: ArrayBuffer | string;
}

export interface Director3DViewportHandle {
	capture(): string | null;
	captureCamera(camera: StageCamera): string | null;
	recordMove(startCamera: StageCamera, endCamera: StageCamera, durationMs: number): Promise<Blob | null>;
}

interface Director3DViewport3DProps {
	readonly stage: StageState;
	readonly viewMode: "director" | "camera";
	readonly activeCameraId: string;
	readonly previewCamera?: StageCamera;
	readonly transformMode: "translate" | "rotate" | "scale";
	readonly selectedActorId: string | null;
	readonly selectedPropId: string | null;
	readonly backdropUrl: string | null;
	readonly modelAssets: Readonly<Record<string, Imported3DModel>>;
	readonly webglErrorLabel?: string;
	readonly onSelectActor: (id: string) => void;
	readonly onSelectProp: (id: string) => void;
	readonly onSelectCamera: (id: string) => void;
	readonly onTransformActor: (id: string, patch: Partial<StageActor>) => void;
	readonly onTransformProp: (id: string, patch: Partial<StageProp>) => void;
}

const MOOD_COLORS: Record<string, number> = {
	day: 0x1e3a8a,
	night: 0x0b1120,
	neon: 0x2e1065,
	golden: 0x78350f,
	overcast: 0x334155,
};

const PROP_DIMENSIONS: Record<StageProp["kind"], { w: number; d: number; h: number }> = {
	box: { w: 0.9, d: 0.9, h: 0.9 },
	sphere: { w: 0.7, d: 0.7, h: 0.7 },
	wall: { w: 3.2, d: 0.2, h: 2.4 },
	table: { w: 1.8, d: 0.9, h: 0.78 },
	door: { w: 1, d: 0.18, h: 2.1 },
	pillar: { w: 0.35, d: 0.35, h: 2.8 },
	light: { w: 0.3, d: 0.3, h: 1.4 },
	model: { w: 1, d: 1, h: 1 },
};

function actorWorldXZ(actor: { x: number; y: number }): { x: number; z: number } {
	return { x: (actor.x - 50) / 10, z: (50 - actor.y) / 10 };
}

function propWorldXZ(prop: { x: number; y: number }): { x: number; z: number } {
	return { x: (prop.x - 50) / 10, z: (50 - prop.y) / 10 };
}

function makeTextSprite(text: string, color = "#e2e8f0"): THREE.Sprite {
	const canvas = document.createElement("canvas");
	canvas.width = 256;
	canvas.height = 64;
	const context = canvas.getContext("2d");
	if (context) {
		context.fillStyle = "rgba(2,6,23,0.65)";
		context.fillRect(0, 0, canvas.width, canvas.height);
		context.fillStyle = color;
		context.font = "600 28px sans-serif";
		context.textAlign = "center";
		context.textBaseline = "middle";
		context.fillText(text, canvas.width / 2, canvas.height / 2);
	}
	const texture = new THREE.CanvasTexture(canvas);
	const material = new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true });
	const sprite = new THREE.Sprite(material);
	sprite.scale.set(1.6, 0.4, 1);
	return sprite;
}

function disposeObject(object: THREE.Object3D) {
	object.traverse((child) => {
		if (child instanceof THREE.Mesh) {
			child.geometry.dispose();
			const material = child.material;
			if (Array.isArray(material)) material.forEach((item) => item.dispose());
			else material.dispose();
		} else if (child instanceof THREE.Sprite) {
			child.material.map?.dispose();
			child.material.dispose();
		}
	});
}

function buildActorObject(actor: StageActor): THREE.Group {
	const group = new THREE.Group();
	group.userData = { selectType: "actor", id: actor.id };
	const color = new THREE.Color(actor.color);
	const material = new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.15 });
	const pose = actor.pose;
	const sitting = pose === "sitting";
	const running = pose === "running";
	const hipY = sitting ? 0.55 : 0.95;
	const shoulderY = sitting ? 1.05 : 1.42;
	const headY = sitting ? 1.25 : 1.68;
	const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, shoulderY - hipY, 4, 10), material);
	torso.position.y = (hipY + shoulderY) / 2;
	torso.userData = group.userData;
	group.add(torso);
	const head = new THREE.Mesh(new THREE.SphereGeometry(0.14, 16, 12), material.clone());
	head.position.set(0, headY, 0);
	head.userData = group.userData;
	group.add(head);
	const limbMaterial = material.clone();
	const makeLimb = (length: number) => new THREE.Mesh(new THREE.CapsuleGeometry(0.055, Math.max(0.1, length - 0.11), 3, 8), limbMaterial);
	const armRaise = actor.armRaise ?? 0;
	const armLength = 0.55;
	const leftArm = makeLimb(armLength);
	const rightArm = makeLimb(armLength);
	leftArm.position.set(-0.23, shoulderY - 0.18, 0.02);
	rightArm.position.set(0.23, shoulderY - 0.18, 0.02);
	leftArm.rotation.z = -0.18 - armRaise * 0.35;
	rightArm.rotation.z = 0.18 + armRaise * 0.35;
	if (pose === "pointing" || pose === "reaching") {
		rightArm.rotation.x = -Math.PI / 2.2;
		rightArm.rotation.z = 0.1;
	}
	if (pose === "guard") {
		leftArm.rotation.x = -0.9;
		rightArm.rotation.x = -0.9;
	}
	if (pose === "embracing") {
		leftArm.rotation.x = -1.15;
		rightArm.rotation.x = -1.15;
		leftArm.rotation.z = 0.35;
		rightArm.rotation.z = -0.35;
	}
	if (pose === "running") {
		leftArm.rotation.x = 0.65;
		rightArm.rotation.x = -0.65;
	}
	leftArm.userData = group.userData;
	rightArm.userData = group.userData;
	group.add(leftArm, rightArm);
	const legLength = sitting ? 0.4 : 0.9;
	const leftLeg = makeLimb(legLength);
	const rightLeg = makeLimb(legLength);
	leftLeg.position.set(-0.11, sitting ? hipY : hipY / 2, sitting ? 0.24 : 0);
	rightLeg.position.set(0.11, sitting ? hipY : hipY / 2, sitting ? 0.24 : 0);
	if (sitting) {
		leftLeg.rotation.x = Math.PI / 2.2;
		rightLeg.rotation.x = Math.PI / 2.2;
	}
	if (running) {
		leftLeg.rotation.x = 0.55;
		rightLeg.rotation.x = -0.55;
	}
	leftLeg.userData = group.userData;
	rightLeg.userData = group.userData;
	group.add(leftLeg, rightLeg);
	const headTurn = ((actor.headTurn ?? 0) * Math.PI) / 180;
	head.rotation.y = headTurn;
	const lean = ((actor.lean ?? 0) * Math.PI) / 180;
	group.rotation.order = "YXZ";
	group.rotation.y = (actor.yaw * Math.PI) / 180;
	group.rotation.x = lean * 0.35;
	group.scale.setScalar(actor.scale);
	const world = actorWorldXZ(actor);
	group.position.set(world.x, 0, world.z);
	const label = makeTextSprite(actor.name);
	label.position.set(0, headY + 0.32, 0);
	group.add(label);
	return group;
}

function buildPropObject(prop: StageProp): THREE.Group {
	const group = new THREE.Group();
	group.userData = { selectType: "prop", id: prop.id };
	const dimensions = PROP_DIMENSIONS[prop.kind];
	const color = new THREE.Color(prop.color);
	const material = new THREE.MeshStandardMaterial({
		color,
		roughness: prop.kind === "light" ? 0.25 : 0.7,
		metalness: 0.1,
		emissive: prop.kind === "light" ? color : new THREE.Color(0x000000),
		emissiveIntensity: prop.kind === "light" ? 1.2 : 0,
	});
	let geometry: THREE.BufferGeometry;
	if (prop.kind === "sphere" || prop.kind === "light") {
		geometry = new THREE.SphereGeometry((prop.kind === "light" ? 0.16 : dimensions.w / 2) * prop.scale, 20, 14);
		group.position.set(0, (prop.kind === "light" ? dimensions.h : dimensions.w / 2) * prop.scale, 0);
	} else if (prop.kind === "pillar") {
		geometry = new THREE.CylinderGeometry(dimensions.w / 2, dimensions.w / 2, dimensions.h, 16);
	} else {
		geometry = new THREE.BoxGeometry(dimensions.w, dimensions.h, dimensions.d);
	}
	const mesh = new THREE.Mesh(geometry, material);
	if (prop.kind !== "sphere" && prop.kind !== "light") mesh.position.y = (dimensions.h * prop.scale) / 2;
	if (prop.kind === "sphere") mesh.position.y = (dimensions.w * prop.scale) / 2;
	if (prop.kind !== "sphere" && prop.kind !== "light" && prop.kind !== "pillar") {
		mesh.scale.setScalar(prop.scale);
		mesh.position.y = (dimensions.h * prop.scale) / 2;
	}
	if (prop.kind === "sphere") mesh.scale.setScalar(prop.scale);
	mesh.userData = group.userData;
	mesh.castShadow = true;
	mesh.receiveShadow = true;
	group.add(mesh);
	if (prop.kind === "light") {
		const pointLight = new THREE.PointLight(color, 18, 8);
		pointLight.position.set(0, dimensions.h * prop.scale, 0);
		group.add(pointLight);
	}
	const world = propWorldXZ(prop);
	group.position.set(world.x, 0, world.z);
	const label = makeTextSprite(prop.name);
	const labelHeight = prop.kind === "light" ? dimensions.h * prop.scale + 0.3 : dimensions.h * prop.scale + 0.25;
	label.position.set(world.x, labelHeight, world.z);
	group.userData.label = label;
	return group;
}

function buildCameraMarker(camera: StageCamera, isActive: boolean): THREE.Group {
	const group = new THREE.Group();
	group.userData = { selectType: "camera", id: camera.id };
	const color = isActive ? 0xfacc15 : 0x38bdf8;
	const material = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: isActive ? 0.7 : 0.2, roughness: 0.4 });
	const body = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.22, 0.24), material);
	body.userData = group.userData;
	group.add(body);
	const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 0.2, 12), material.clone());
	lens.rotation.x = Math.PI / 2;
	lens.position.z = 0.2;
	lens.userData = group.userData;
	group.add(lens);
	const world = actorWorldXZ(camera);
	group.position.set(world.x, Math.max(0.2, camera.height), world.z);
	group.rotation.y = (camera.yaw * Math.PI) / 180;
	const label = makeTextSprite(camera.label, isActive ? "#facc15" : "#e2e8f0");
	label.position.set(0, 0.42, 0);
	group.add(label);
	return group;
}

function cameraForward(camera: StageCamera): THREE.Vector3 {
	const yaw = (camera.yaw * Math.PI) / 180;
	return new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
}

function applyStageCamera(camera: THREE.PerspectiveCamera, stageCamera: StageCamera) {
	const world = actorWorldXZ(stageCamera);
	camera.position.set(world.x, Math.max(0.1, stageCamera.height), world.z);
	const forward = cameraForward(stageCamera);
	camera.lookAt(camera.position.clone().add(forward.multiplyScalar(5)));
	camera.fov = (2 * Math.atan(12 / Math.max(8, stageCamera.focal)) * 180) / Math.PI;
	camera.aspect = stageCamera.aspect === "9:16" ? 9 / 16 : stageCamera.aspect === "1:1" ? 1 : 16 / 9;
	camera.near = 0.05;
	camera.far = 120;
	camera.updateProjectionMatrix();
}

export const Director3DViewport3D = forwardRef<Director3DViewportHandle, Director3DViewport3DProps>(
	function Director3DViewport3D(props, ref) {
		const containerRef = useRef<HTMLDivElement>(null);
		const [fallback, setFallback] = useState(false);
		const stateRef = useRef(props);
		stateRef.current = props;
		type EngineState = {
			renderer: THREE.WebGLRenderer;
			scene: THREE.Scene;
			directorCamera: THREE.PerspectiveCamera;
			shotCamera: THREE.PerspectiveCamera;
			contentGroup: THREE.Group;
			cameraGroup: THREE.Group;
			grid: THREE.GridHelper;
			ambient: THREE.AmbientLight;
			keyLight: THREE.DirectionalLight;
			transform: TransformControls;
			actors: Map<string, THREE.Group>;
			props: Map<string, THREE.Group>;
			cameras: Map<string, THREE.Group>;
			models: Map<string, THREE.Object3D>;
			modelObjects: Map<string, THREE.Object3D>;
			orbit: { theta: number; phi: number; radius: number };
			recording?: {
				start: StageCamera;
				end: StageCamera;
				startedAt: number;
				durationMs: number;
				recorder: MediaRecorder;
				chunks: Blob[];
				resolve: (blob: Blob | null) => void;
			};
			selectedKey?: string;
		};
		const engineRef = useRef<EngineState | null>(null);

		useImperativeHandle(ref, () => ({
			capture() {
				const engine = engineRef.current;
				if (!engine) return null;
				try {
					engine.renderer.render(
						engine.scene,
						stateRef.current.viewMode === "camera" ? engine.shotCamera : engine.directorCamera,
					);
					const source = engine.renderer.domElement;
					const maxWidth = 720;
					const scale = Math.min(1, maxWidth / Math.max(1, source.width));
					const canvas = document.createElement("canvas");
					canvas.width = Math.max(1, Math.round(source.width * scale));
					canvas.height = Math.max(1, Math.round(source.height * scale));
					const context = canvas.getContext("2d");
					if (!context) return null;
					context.drawImage(source, 0, 0, canvas.width, canvas.height);
					return canvas.toDataURL("image/jpeg", 0.72);
				} catch {
					return null;
				}
			},
			captureCamera(camera) {
				const engine = engineRef.current;
				if (!engine) return null;
				try {
					const container = containerRef.current;
					const canvas = engine.renderer.domElement;
					const width = Math.max(1, container?.clientWidth ?? canvas.clientWidth);
					const height = Math.max(1, container?.clientHeight ?? canvas.clientHeight);
					const aspect = camera.aspect === "9:16" ? 9 / 16 : camera.aspect === "1:1" ? 1 : 16 / 9;
					applyStageCamera(engine.shotCamera, camera);
					let viewW = width;
					let viewH = height;
					if (width / height > aspect) viewW = height * aspect;
					else viewH = width / aspect;
					const prevCameraVisible = engine.cameraGroup.visible;
					const prevGridVisible = engine.grid.visible;
					engine.cameraGroup.visible = false;
					engine.grid.visible = false;
					let dataUrl: string | null = null;
					try {
						engine.renderer.setViewport(0, 0, width, height);
						engine.renderer.setClearColor(0x030712, 1);
						engine.renderer.clear();
						engine.renderer.setViewport((width - viewW) / 2, (height - viewH) / 2, viewW, viewH);
						engine.renderer.setScissor((width - viewW) / 2, (height - viewH) / 2, viewW, viewH);
						engine.renderer.setScissorTest(true);
						engine.shotCamera.aspect = aspect;
						engine.shotCamera.updateProjectionMatrix();
						engine.renderer.render(engine.scene, engine.shotCamera);
						const cropW = Math.round(canvas.width * (viewW / width));
						const cropH = Math.round(canvas.height * (viewH / height));
						const out = document.createElement("canvas");
						const maxWidth = 720;
						const outScale = Math.min(1, maxWidth / Math.max(1, cropW));
						out.width = Math.max(1, Math.round(cropW * outScale));
						out.height = Math.max(1, Math.round(cropH * outScale));
						const context = out.getContext("2d");
						if (context) {
							context.drawImage(canvas, Math.round((canvas.width - cropW) / 2), Math.round((canvas.height - cropH) / 2), cropW, cropH, 0, 0, out.width, out.height);
							dataUrl = out.toDataURL("image/jpeg", 0.8);
						}
					} finally {
						engine.cameraGroup.visible = prevCameraVisible;
						engine.grid.visible = prevGridVisible;
						engine.renderer.setScissorTest(false);
						engine.renderer.setViewport(0, 0, width, height);
					}
					return dataUrl;
				} catch {
					return null;
				}
			},
			async recordMove(startCamera, endCamera, durationMs) {
				const engine = engineRef.current;
				if (!engine) return null;
				const canvas = engine.renderer.domElement;
				if (typeof canvas.captureStream !== "function" || typeof MediaRecorder === "undefined") return null;
				const preferred = ["video/mp4;codecs=avc1", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];
				const mime = preferred.find((type) => {
					try {
						return MediaRecorder.isTypeSupported(type);
					} catch {
						return false;
					}
				});
				const stream = canvas.captureStream(30);
				const recorder = mime ? new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 4_000_000 }) : new MediaRecorder(stream);
				const chunks: Blob[] = [];
				recorder.ondataavailable = (event) => {
					if (event.data.size > 0) chunks.push(event.data);
				};
				return await new Promise<Blob | null>((resolve) => {
					recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType || mime || "video/webm" }));
					engine.recording = {
						start: startCamera,
						end: endCamera,
						startedAt: performance.now(),
						durationMs,
						recorder,
						chunks,
						resolve,
					};
					recorder.start();
				});
			},
		}));

		useEffect(() => {
			const container = containerRef.current;
			if (!container || typeof WebGLRenderingContext === "undefined") {
				setFallback(true);
				return;
			}
			let renderer: THREE.WebGLRenderer;
			try {
				renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
			} catch {
				setFallback(true);
				return;
			}
			renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
			renderer.setSize(container.clientWidth || 800, container.clientHeight || 500);
			renderer.shadowMap.enabled = true;
			container.appendChild(renderer.domElement);
			const scene = new THREE.Scene();
			const directorCamera = new THREE.PerspectiveCamera(42, 1, 0.05, 200);
			const shotCamera = new THREE.PerspectiveCamera(45, 16 / 9, 0.05, 200);
			const ambient = new THREE.AmbientLight(0xffffff, 1);
			const keyLight = new THREE.DirectionalLight(0xfff1d6, 1.6);
			const fillLight = new THREE.HemisphereLight(0x93c5fd, 0x0f172a, 0.6);
			scene.add(ambient, keyLight, fillLight);
			const grid = new THREE.GridHelper(12, 12, 0x64748b, 0x334155);
			scene.add(grid);
			const floor = new THREE.Mesh(
				new THREE.PlaneGeometry(12, 12),
				new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.95, metalness: 0.05 }),
			);
			floor.rotation.x = -Math.PI / 2;
			floor.position.y = -0.01;
			floor.receiveShadow = true;
			scene.add(floor);
			const contentGroup = new THREE.Group();
			const cameraGroup = new THREE.Group();
			scene.add(contentGroup, cameraGroup);
			const transform = new TransformControls(directorCamera, renderer.domElement);
			transform.setSize(0.75);
			scene.add(transform.getHelper());
			const engine: EngineState = {
				renderer,
				scene,
				directorCamera,
				shotCamera,
				contentGroup,
				cameraGroup,
				grid,
				ambient,
				keyLight,
				transform,
				actors: new Map<string, THREE.Group>(),
				props: new Map<string, THREE.Group>(),
				cameras: new Map<string, THREE.Group>(),
				models: new Map<string, THREE.Object3D>(),
				modelObjects: new Map<string, THREE.Object3D>(),
				orbit: { theta: 0.55, phi: 0.95, radius: 11 },
				recording: undefined,
				selectedKey: undefined,
			};
			engineRef.current = engine;

			const raycaster = new THREE.Raycaster();
			const pointer = new THREE.Vector2();
			let dragMode: "orbit" | "click" | null = null;
			let lastPointer = { x: 0, y: 0 };
			let moved = 0;
			const onPointerDown = (event: PointerEvent) => {
				if (engine.transform.dragging) return;
				dragMode = "click";
				lastPointer = { x: event.clientX, y: event.clientY };
				moved = 0;
			};
			const onPointerMove = (event: PointerEvent) => {
				if (dragMode !== "orbit" && dragMode !== "click") return;
				if (dragMode === "click") moved += Math.abs(event.clientX - lastPointer.x) + Math.abs(event.clientY - lastPointer.y);
				if (moved > 4 && dragMode === "click") dragMode = "orbit";
				if (dragMode === "orbit" && stateRef.current.viewMode === "director") {
					const dx = event.clientX - lastPointer.x;
					const dy = event.clientY - lastPointer.y;
					engine.orbit.theta -= dx * 0.008;
					engine.orbit.phi = Math.min(1.45, Math.max(0.2, engine.orbit.phi + dy * 0.006));
				}
				lastPointer = { x: event.clientX, y: event.clientY };
			};
			const onPointerUp = (event: PointerEvent) => {
				const mode = dragMode;
				dragMode = null;
				if (mode !== "click") return;
				const rect = renderer.domElement.getBoundingClientRect();
				pointer.x = ((event.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
				pointer.y = -((event.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
				raycaster.setFromCamera(pointer, stateRef.current.viewMode === "camera" ? shotCamera : directorCamera);
				const hits = raycaster.intersectObjects([contentGroup, cameraGroup], true);
				const hit = hits.find((item) => item.object.userData?.selectType);
				if (!hit) return;
				const data = hit.object.userData;
				if (data.selectType === "actor") stateRef.current.onSelectActor(data.id);
				else if (data.selectType === "prop") stateRef.current.onSelectProp(data.id);
				else if (data.selectType === "camera") stateRef.current.onSelectCamera(data.id);
			};
			const onWheel = (event: WheelEvent) => {
				if (stateRef.current.viewMode !== "director") return;
				event.preventDefault();
				engine.orbit.radius = Math.min(28, Math.max(4, engine.orbit.radius + event.deltaY * 0.01));
			};
			const canvas = renderer.domElement;
			canvas.addEventListener("pointerdown", onPointerDown);
			window.addEventListener("pointermove", onPointerMove);
			window.addEventListener("pointerup", onPointerUp);
			canvas.addEventListener("wheel", onWheel, { passive: false });
			let committedOnMouseUp = false;
			const onTransformMouseUp = () => {
				if (committedOnMouseUp) return;
				const object = transform.object;
				if (!object) return;
				const key = engine.selectedKey;
				if (!key) return;
				const payload = object.userData.selectType === "actor" ? "actor" : "prop";
				const id = object.userData.id as string;
				const x = Math.round((object.position.x * 10 + 50) * 10) / 10;
				const y = Math.round((50 - object.position.z * 10) * 10) / 10;
				const yaw = typeof object.rotation.y === "number" ? Math.round((object.rotation.y * 180) / Math.PI) : 0;
				const scale = object.scale.x;
				if (payload === "actor") stateRef.current.onTransformActor(id, { x, y, yaw, scale });
				else stateRef.current.onTransformProp(id, { x, y, scale });
				committedOnMouseUp = true;
				window.setTimeout(() => {
					committedOnMouseUp = false;
				}, 0);
			};
			transform.addEventListener("mouseUp", onTransformMouseUp);

			let animationFrame = 0;
			const render = (now: number) => {
				if (stateRef.current.viewMode === "director") {
					engine.directorCamera.aspect = Math.max(0.1, container.clientWidth / Math.max(1, container.clientHeight));
					const { theta, phi, radius } = engine.orbit;
					engine.directorCamera.position.set(
						Math.sin(theta) * Math.sin(phi) * radius,
						Math.cos(phi) * radius + 1.8,
						Math.cos(theta) * Math.sin(phi) * radius,
					);
					engine.directorCamera.lookAt(0, 1.1, 0);
					engine.directorCamera.updateProjectionMatrix();
					renderer.setViewport(0, 0, container.clientWidth, container.clientHeight);
					renderer.setScissorTest(false);
					renderer.render(engine.scene, engine.directorCamera);
				} else {
					const active =
						stateRef.current.previewCamera ??
						stateRef.current.stage.cameras.find((camera) => camera.id === stateRef.current.activeCameraId) ??
						stateRef.current.stage.cameras[0];
					if (engine.recording) {
						const elapsed = Math.min(1, (now - engine.recording.startedAt) / engine.recording.durationMs);
						const start = engine.recording.start;
						const end = engine.recording.end;
						applyStageCamera(engine.shotCamera, {
							...start,
							x: start.x + (end.x - start.x) * elapsed,
							y: start.y + (end.y - start.y) * elapsed,
							height: start.height + (end.height - start.height) * elapsed,
							yaw: start.yaw + (end.yaw - start.yaw) * elapsed,
							focal: start.focal + (end.focal - start.focal) * elapsed,
						});
						if (elapsed >= 1) {
							const recorder = engine.recording.recorder;
							const resolve = engine.recording.resolve;
							engine.recording = undefined;
							if (recorder.state !== "inactive") recorder.stop();
							else resolve(null);
						}
					} else if (active) {
						applyStageCamera(engine.shotCamera, active);
					}
					const width = container.clientWidth;
					const height = container.clientHeight;
					const aspect = active?.aspect === "9:16" ? 9 / 16 : active?.aspect === "1:1" ? 1 : 16 / 9;
					let viewW = width;
					let viewH = height;
					if (width / Math.max(1, height) > aspect) viewW = height * aspect;
					else viewH = width / aspect;
					renderer.setViewport(0, 0, width, height);
					renderer.setClearColor(0x030712, 1);
					renderer.clear();
					renderer.setViewport((width - viewW) / 2, (height - viewH) / 2, viewW, viewH);
					renderer.setScissor((width - viewW) / 2, (height - viewH) / 2, viewW, viewH);
					renderer.setScissorTest(true);
					engine.shotCamera.aspect = aspect;
					engine.shotCamera.updateProjectionMatrix();
					renderer.render(engine.scene, engine.shotCamera);
				}
				animationFrame = requestAnimationFrame(render);
			};
			animationFrame = requestAnimationFrame(render);

			const resizeObserver = new ResizeObserver(() => {
				const width = container.clientWidth;
				const height = container.clientHeight;
				if (width > 0 && height > 0) renderer.setSize(width, height);
			});
			resizeObserver.observe(container);

			return () => {
				cancelAnimationFrame(animationFrame);
				resizeObserver.disconnect();
				canvas.removeEventListener("pointerdown", onPointerDown);
				window.removeEventListener("pointermove", onPointerMove);
				window.removeEventListener("pointerup", onPointerUp);
				canvas.removeEventListener("wheel", onWheel);
				transform.removeEventListener("mouseUp", onTransformMouseUp);
				transform.detach();
				transform.dispose();
				disposeObject(contentGroup);
				disposeObject(cameraGroup);
				renderer.dispose();
				if (canvas.parentElement === container) container.removeChild(canvas);
				engineRef.current = null;
			};
		}, []);

		useEffect(() => {
			const engine = engineRef.current;
			if (!engine) return;
			const { stage } = props;
			if (props.backdropUrl) {
				const backdropTexture = new THREE.TextureLoader().load(props.backdropUrl);
				backdropTexture.mapping = THREE.EquirectangularReflectionMapping;
				backdropTexture.colorSpace = THREE.SRGBColorSpace;
				engine.scene.background = backdropTexture;
				engine.scene.environment = backdropTexture;
			} else {
				engine.scene.background = new THREE.Color(MOOD_COLORS[stage.lightMood] ?? 0x0b1120);
				engine.scene.environment = null;
			}
			engine.ambient.intensity = stage.ambientIntensity;
			const angle = (stage.keyLightAngle * Math.PI) / 180;
			engine.keyLight.position.set(Math.cos(angle) * 6, 7, Math.sin(angle) * 6);
			engine.grid.visible = stage.showGrid;
			for (const object of engine.modelObjects.values()) {
				engine.contentGroup.remove(object);
			}
			engine.modelObjects.clear();
			const nextActorIds = new Set(stage.actors.map((actor) => actor.id));
			for (const [id, object] of engine.actors) {
				if (!nextActorIds.has(id)) {
					engine.contentGroup.remove(object);
					disposeObject(object);
					engine.actors.delete(id);
				}
			}
			for (const actor of stage.actors) {
				const existing = engine.actors.get(actor.id);
				if (existing) {
					engine.contentGroup.remove(existing);
					disposeObject(existing);
					engine.actors.delete(actor.id);
				}
				if (!actor.visible) continue;
				const object = buildActorObject(actor);
				engine.actors.set(actor.id, object);
				engine.contentGroup.add(object);
			}
			const nextPropIds = new Set(stage.props.map((prop) => prop.id));
			for (const [id, object] of engine.props) {
				if (!nextPropIds.has(id)) {
					engine.contentGroup.remove(object);
					disposeObject(object);
					engine.props.delete(id);
				}
			}
			for (const prop of stage.props) {
				const existing = engine.props.get(prop.id);
				if (existing) {
					engine.contentGroup.remove(existing);
					disposeObject(existing);
					engine.props.delete(prop.id);
				}
				if (!prop.visible) continue;
				const object = buildPropObject(prop);
				engine.props.set(prop.id, object);
				engine.contentGroup.add(object);
				if (prop.kind === "model") {
					const asset = props.modelAssets[prop.id];
					const cached = engine.models.get(prop.id);
					if (cached) {
						const clone = cached.clone(true);
						clone.traverse((child) => {
							child.userData = { selectType: "prop", id: prop.id };
						});
						clone.position.x += object.position.x - (cached.userData.baseX ?? 0);
						clone.position.z += object.position.z - (cached.userData.baseZ ?? 0);
						clone.scale.multiplyScalar(prop.scale);
						engine.contentGroup.add(clone);
						engine.modelObjects.set(prop.id, clone);
						object.visible = false;
					} else if (asset) {
						const place = (model: THREE.Object3D) => {
							const bounds = new THREE.Box3().setFromObject(model);
							const size = bounds.getSize(new THREE.Vector3());
							const maxSize = Math.max(size.x, size.y, size.z, 0.1);
							model.scale.multiplyScalar(1 / maxSize);
							const normalized = new THREE.Box3().setFromObject(model);
							model.position.y -= normalized.min.y;
							model.userData.baseX = 0;
							model.userData.baseZ = 0;
							model.traverse((child) => {
								child.userData = { selectType: "prop", id: prop.id };
							});
							engine.models.set(prop.id, model);
							const clone = model.clone(true);
							clone.position.x += object.position.x;
							clone.position.z += object.position.z;
							clone.scale.multiplyScalar(prop.scale);
							engine.contentGroup.add(clone);
							engine.modelObjects.set(prop.id, clone);
							object.visible = false;
						};
						try {
							if (asset.format === "obj" && typeof asset.data === "string") {
								place(new OBJLoader().parse(asset.data));
							} else if (asset.data instanceof ArrayBuffer) {
								if (asset.format === "gltf") {
									new GLTFLoader().parse(
										asset.data,
										"",
										(gltf) => place(gltf.scene),
										() => undefined,
									);
								} else {
									new GLTFLoader().parse(
										asset.data,
										"",
										(gltf) => place(gltf.scene),
										() => undefined,
									);
								}
							}
						} catch {
							// keep procedural placeholder when parsing fails
						}
					}
				}
			}
			const nextCameraIds = new Set(stage.cameras.map((camera) => camera.id));
			for (const [id, object] of engine.cameras) {
				if (!nextCameraIds.has(id)) {
					engine.cameraGroup.remove(object);
					disposeObject(object);
					engine.cameras.delete(id);
				}
			}
			for (const camera of stage.cameras) {
				const existing = engine.cameras.get(camera.id);
				if (existing) {
					engine.cameraGroup.remove(existing);
					disposeObject(existing);
				}
				const marker = buildCameraMarker(camera, camera.id === props.activeCameraId);
				engine.cameras.set(camera.id, marker);
				engine.cameraGroup.add(marker);
			}
			engine.cameraGroup.visible = props.viewMode === "director";
			engine.grid.visible = props.viewMode === "director" && stage.showGrid;

			const selectedObject = props.selectedActorId
				? engine.actors.get(props.selectedActorId)
				: props.selectedPropId
					? engine.props.get(props.selectedPropId)
					: null;
			if (selectedObject) {
				engine.transform.setMode(props.transformMode);
				engine.transform.attach(selectedObject);
			} else {
				engine.transform.detach();
			}
		}, [props]);

		if (fallback) {
			return (
				<div
					ref={containerRef}
					className="otv-d3d-webgl-error grid h-full w-full place-items-center text-xs text-muted-foreground"
				>
					{props.webglErrorLabel ?? "studio.d3d.webglUnavailable"}
				</div>
			);
		}
		return <div ref={containerRef} className="otv-d3d-viewport relative h-full w-full overflow-hidden" />;
	},
);
