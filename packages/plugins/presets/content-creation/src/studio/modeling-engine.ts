import * as THREE from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";

/**
 * A small, dependency-free parametric modeling engine for the plugin's 3D studio.
 *
 * The modeling code is a declarative JS object literal:
 *
 *   export default {
 *     name: "street-lamp",
 *     parts: [
 *       { type: "box", size: [0.6, 0.6, 0.2], at: [0, 0.1, 0] },
 *       { type: "cylinder", radius: 0.08, height: 2.4, at: [0, 1.4, 0], segs: 16 },
 *       { type: "sphere", radius: 0.24, at: [0, 2.75, 0], emissive: "#ffd166" },
 *     ],
 *   };
 *
 * Coordinates are meters, Y is up. Every part is compiled into real THREE geometry, exported as
 * binary GLB for the stage viewport and can be rendered into four-view PNG previews.
 */

export type ModelingPartType = "box" | "sphere" | "cylinder" | "cone" | "torus" | "capsule" | "pipe" | "plane";
export type ModelingVec3 = readonly [number, number, number];

export interface ModelingPart {
	readonly type: ModelingPartType;
	readonly name?: string;
	readonly at: ModelingVec3;
	readonly rot: ModelingVec3;
	readonly scale: ModelingVec3;
	readonly size: ModelingVec3;
	readonly radius: number;
	readonly radiusTop: number;
	readonly radiusBottom: number;
	readonly height: number;
	readonly tube: number;
	readonly outerRadius: number;
	readonly innerRadius: number;
	readonly segs: number;
	readonly color: string;
	readonly roughness: number;
	readonly metalness: number;
	readonly emissive?: string;
	readonly emissiveIntensity: number;
	readonly opacity: number;
}

export interface ModelingDocument {
	readonly name: string;
	readonly parts: readonly ModelingPart[];
}

export interface ModelingStats {
	readonly meshes: number;
	readonly triangles: number;
}

export interface BuiltModelingModel {
	readonly object: THREE.Group;
	readonly stats: ModelingStats;
}

export type ModelingView = "front" | "back" | "left" | "right" | "iso" | "top";

const PART_TYPES: Readonly<Record<string, ModelingPartType>> = {
	box: "box",
	cube: "box",
	sphere: "sphere",
	orb: "sphere",
	icosphere: "sphere",
	cylinder: "cylinder",
	cyl: "cylinder",
	cone: "cone",
	torus: "torus",
	ring: "torus",
	capsule: "capsule",
	pipe: "pipe",
	tube: "pipe",
	plane: "plane",
	wall: "box",
};

const DEFAULT_COLOR = "#94a3b8";
const MAX_PARTS = 240;

function stripComments(source: string): string {
	let out = "";
	let quote: string | null = null;
	for (let i = 0; i < source.length; i += 1) {
		const ch = source[i]!;
		const next = source[i + 1];
		if (quote) {
			out += ch;
			if (ch === "\\") {
				out += next ?? "";
				i += 1;
			} else if (ch === quote) {
				quote = null;
			}
			continue;
		}
		if (ch === '"' || ch === "'") {
			quote = ch;
			out += ch;
			continue;
		}
		if (ch === "/" && next === "/") {
			while (i < source.length && source[i] !== "\n") i += 1;
			out += "\n";
			continue;
		}
		if (ch === "/" && next === "*") {
			i += 2;
			while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) i += 1;
			i += 1;
			continue;
		}
		out += ch;
	}
	return out;
}

/** Recursive-descent parser for the JSON5-ish object literal used by modeling presets. */
class ObjectLiteralParser {
	private index = 0;
	constructor(private readonly source: string) {}

	parse(): unknown {
		this.skip();
		if (this.index >= this.source.length) throw new Error("empty modeling code");
		const value = this.value();
		this.skip();
		if (this.index < this.source.length && this.source[this.index] !== ";") {
			// Allow trailing tokens after the root object (e.g. `export default ...` wrappers).
			const rest = this.source.slice(this.index).trim();
			if (rest && rest !== ";") {
				// Tolerant: ignore a trailing semicolon or export wrapper remnants.
			}
		}
		return value;
	}

	private skip(): void {
		while (this.index < this.source.length && /\s/.test(this.source[this.index]!)) this.index += 1;
	}

	private value(): unknown {
		this.skip();
		const ch = this.source[this.index];
		if (ch === undefined) throw new Error("unexpected end of code");
		if (ch === "{") return this.object();
		if (ch === "[") return this.array();
		if (ch === '"' || ch === "'") return this.string();
		if (ch === "-" || ch === "+" || ch === "." || (ch >= "0" && ch <= "9")) return this.number();
		if (/[A-Za-z_$]/.test(ch)) return this.identifierValue();
		throw new Error(`unexpected character "${ch}"`);
	}

	private object(): Record<string, unknown> {
		this.index += 1;
		const result: Record<string, unknown> = {};
		this.skip();
		if (this.source[this.index] === "}") {
			this.index += 1;
			return result;
		}
		for (let guard = 0; guard < 10_000; guard += 1) {
			this.skip();
			if (this.source[this.index] === "}") {
				this.index += 1;
				return result;
			}
			const ch = this.source[this.index];
			let key: string;
			if (ch === '"' || ch === "'") key = this.string();
			else key = this.identifier();
			this.skip();
			if (this.source[this.index] !== ":") throw new Error(`expected ":" after ${key}`);
			this.index += 1;
			result[key] = this.value();
			this.skip();
			const sep = this.source[this.index];
			if (sep === ",") {
				this.index += 1;
				continue;
			}
			if (sep === "}") {
				this.index += 1;
				return result;
			}
			throw new Error(`expected "," or "}" but got "${sep ?? "EOF"}"`);
		}
		throw new Error("object literal is too deep");
	}

	private array(): unknown[] {
		this.index += 1;
		const result: unknown[] = [];
		this.skip();
		if (this.source[this.index] === "]") {
			this.index += 1;
			return result;
		}
		for (let guard = 0; guard < 100_000; guard += 1) {
			this.skip();
			if (this.source[this.index] === "]") {
				this.index += 1;
				return result;
			}
			result.push(this.value());
			this.skip();
			const sep = this.source[this.index];
			if (sep === ",") {
				this.index += 1;
				continue;
			}
			if (sep === "]") {
				this.index += 1;
				return result;
			}
			throw new Error(`expected "," or "]" but got "${sep ?? "EOF"}"`);
		}
		throw new Error("array literal is too large");
	}

	private string(): string {
		const quote = this.source[this.index]!;
		this.index += 1;
		let out = "";
		while (this.index < this.source.length) {
			const ch = this.source[this.index]!;
			this.index += 1;
			if (ch === quote) return out;
			if (ch !== "\\") {
				out += ch;
				continue;
			}
			const esc = this.source[this.index];
			this.index += 1;
			if (esc === undefined) break;
			if (esc === "n") out += "\n";
			else if (esc === "t") out += "\t";
			else if (esc === "r") out += "\r";
			else if (esc === "u") {
				const hex = this.source.slice(this.index, this.index + 4);
				if (/^[0-9a-fA-F]{4}$/.test(hex)) {
					out += String.fromCharCode(Number.parseInt(hex, 16));
					this.index += 4;
				}
			} else out += esc;
		}
		throw new Error("unterminated string");
	}

	private number(): number {
		const match = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(this.source.slice(this.index));
		if (!match) throw new Error("invalid number");
		this.index += match[0].length;
		return Number(match[0]);
	}

	private identifier(): string {
		const match = /^[A-Za-z_$][\w$-]*/.exec(this.source.slice(this.index));
		if (!match) throw new Error(`unexpected token at "${this.source.slice(this.index, this.index + 12)}"`);
		this.index += match[0].length;
		return match[0];
	}

	private identifierValue(): unknown {
		const name = this.identifier();
		if (name === "true") return true;
		if (name === "false") return false;
		if (name === "null" || name === "undefined") return null;
		return name;
	}
}

function asRecord(value: unknown): Record<string, unknown> | null {
	return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function finiteNumber(value: unknown, fallback: number): number {
	return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function positive(value: unknown, fallback: number): number {
	const n = finiteNumber(value, fallback);
	return n > 0 ? n : fallback;
}

function vec3(value: unknown, fallback: ModelingVec3): ModelingVec3 {
	if (Array.isArray(value)) {
		return [finiteNumber(value[0], fallback[0]), finiteNumber(value[1], fallback[1]), finiteNumber(value[2], fallback[2])];
	}
	const record = asRecord(value);
	if (record) {
		return [
			finiteNumber(record.x, fallback[0]),
			finiteNumber(record.y, fallback[1]),
			finiteNumber(record.z, fallback[2]),
		];
	}
	return fallback;
}

function normalizeColor(value: unknown, fallback = DEFAULT_COLOR): string {
	if (typeof value === "string" && value.trim()) return value.trim();
	return fallback;
}

function normalizePart(raw: unknown, index: number): ModelingPart {
	const record = asRecord(raw) ?? {};
	const rawType = typeof record.type === "string" ? record.type.toLowerCase() : "box";
	const type = PART_TYPES[rawType];
	if (!type) throw new Error(`part ${index + 1}: unknown type "${rawType}"`);
	const at: ModelingVec3 =
		record.at !== undefined
			? vec3(record.at, [0, 0, 0])
			: [finiteNumber(record.x, 0), finiteNumber(record.y, 0), finiteNumber(record.z, 0)];
	const rot = vec3(record.rot ?? record.rotation, [0, 0, 0]);
	const scaleValue = record.scale;
	const scale: ModelingVec3 =
		Array.isArray(scaleValue) || asRecord(scaleValue)
			? vec3(scaleValue, [1, 1, 1])
			: [positive(scaleValue, 1), positive(scaleValue, 1), positive(scaleValue, 1)];
	const rawSize = record.size ?? record.dimensions;
	const size = typeof rawSize === "number"
		? [positive(rawSize, 1), positive(rawSize, 1), positive(rawSize, 1)] as ModelingVec3
		: vec3(rawSize, [1, 1, 1]).map((part) => positive(part, 1)) as unknown as ModelingVec3;
	const radius = positive(record.radius, type === "sphere" ? 0.5 : 0.25);
	return {
		type,
		...(typeof record.name === "string" && record.name.trim() ? { name: record.name.trim() } : {}),
		at,
		rot,
		scale,
		size,
		radius,
		radiusTop: positive(record.radiusTop ?? record.radius, radius),
		radiusBottom: positive(record.radiusBottom ?? record.radius, radius),
		height: positive(record.height ?? record.depth, type === "cylinder" || type === "cone" || type === "capsule" ? 1 : 0.5),
		tube: positive(record.tube, 0.08),
		outerRadius: positive(record.outerRadius ?? record.radius, 0.3),
		innerRadius: positive(record.innerRadius, Math.max(0.02, radius * 0.7)),
		segs: Math.max(3, Math.min(128, Math.round(positive(record.segs ?? record.segments, 24)))),
		color: normalizeColor(record.color),
		roughness: Math.min(1, Math.max(0, finiteNumber(record.roughness, 0.55))),
		metalness: Math.min(1, Math.max(0, finiteNumber(record.metalness ?? record.metallic, 0.1))),
		...(typeof record.emissive === "string" && record.emissive.trim()
			? { emissive: record.emissive.trim() }
			: {}),
		emissiveIntensity: Math.max(0, finiteNumber(record.emissiveIntensity, 1.2)),
		opacity: Math.min(1, Math.max(0.05, finiteNumber(record.opacity ?? record.transmissionOpacity, 1))),
	};
}

export function parseModelingDocument(code: string): ModelingDocument {
	const cleaned = stripComments(code).trim();
	if (!cleaned) throw new Error("modeling code is empty");
	const start = cleaned.indexOf("{");
	if (start < 0) throw new Error("modeling code must contain an object literal");
	const parsed = new ObjectLiteralParser(cleaned.slice(start)).parse();
	const record = asRecord(parsed);
	if (!record) throw new Error("modeling document must be an object");
	const rawParts = record.parts;
	if (!Array.isArray(rawParts) || rawParts.length === 0) throw new Error("modeling document needs a non-empty parts array");
	if (rawParts.length > MAX_PARTS) throw new Error(`too many parts (max ${MAX_PARTS})`);
	const parts = rawParts.map((part, index) => normalizePart(part, index));
	const name = typeof record.name === "string" && record.name.trim() ? record.name.trim() : "sculta-model";
	return { name, parts };
}

function partGeometry(part: ModelingPart): THREE.BufferGeometry {
	const segs = part.segs;
	switch (part.type) {
		case "box":
			return new THREE.BoxGeometry(part.size[0], part.size[1], part.size[2]);
		case "plane":
			return new THREE.PlaneGeometry(part.size[0] || 1, part.size[1] || 1);
		case "sphere":
			return new THREE.SphereGeometry(part.radius, Math.max(12, segs), Math.max(8, Math.round(segs * 0.65)));
		case "cylinder":
			return new THREE.CylinderGeometry(part.radiusTop, part.radiusBottom, part.height, segs);
		case "cone":
			return new THREE.ConeGeometry(part.radius, part.height, segs);
		case "torus":
			return new THREE.TorusGeometry(part.radius, part.tube, Math.max(8, Math.round(segs / 2)), segs);
		case "capsule":
			return new THREE.CapsuleGeometry(part.radius, Math.max(0.01, part.height), 8, Math.max(10, Math.round(segs / 2)));
		case "pipe": {
			const outer = part.outerRadius;
			const inner = Math.min(part.innerRadius, outer - 0.005) || outer * 0.6;
			const shape = new THREE.Shape();
			shape.absarc(0, 0, outer, 0, Math.PI * 2, false);
			const hole = new THREE.Path();
			hole.absarc(0, 0, inner, 0, Math.PI * 2, true);
			shape.holes.push(hole);
			const geometry = new THREE.ExtrudeGeometry(shape, {
				depth: part.height,
				bevelEnabled: false,
				curveSegments: segs,
			});
			geometry.rotateX(-Math.PI / 2);
			return geometry;
		}
	}
}

function colorOf(value: string, fallback: string): THREE.Color {
	try {
		return new THREE.Color(value);
	} catch {
		return new THREE.Color(fallback);
	}
}

export function buildModelingModel(doc: ModelingDocument): BuiltModelingModel {
	const root = new THREE.Group();
	root.name = doc.name;
	let triangles = 0;
	let meshes = 0;
	for (const [index, part] of doc.parts.entries()) {
		const geometry = partGeometry(part);
		const material = new THREE.MeshStandardMaterial({
			color: colorOf(part.color, DEFAULT_COLOR),
			roughness: part.roughness,
			metalness: part.metalness,
			transparent: part.opacity < 1,
			opacity: part.opacity,
			...(part.type === "plane" ? { side: THREE.DoubleSide } : {}),
		});
		if (part.emissive) {
			material.emissive = colorOf(part.emissive, "#ffffff");
			material.emissiveIntensity = part.emissiveIntensity;
		}
		const mesh = new THREE.Mesh(geometry, material);
		mesh.name = part.name ?? `${part.type}-${index + 1}`;
		mesh.position.set(part.at[0], part.at[1], part.at[2]);
		mesh.rotation.set(
			THREE.MathUtils.degToRad(part.rot[0]),
			THREE.MathUtils.degToRad(part.rot[1]),
			THREE.MathUtils.degToRad(part.rot[2]),
		);
		mesh.scale.set(part.scale[0], part.scale[1], part.scale[2]);
		root.add(mesh);
		const indexCount = geometry.index?.count ?? geometry.attributes.position?.count ?? 0;
		triangles += Math.floor(indexCount / 3);
		meshes += 1;
	}
	root.updateMatrixWorld(true);
	return { object: root, stats: { meshes, triangles } };
}

export async function exportModelingGlb(object: THREE.Object3D): Promise<ArrayBuffer> {
	const exporter = new GLTFExporter();
	const result = await exporter.parseAsync(object, { binary: true });
	if (result instanceof ArrayBuffer) return result;
	if (ArrayBuffer.isView(result)) {
		return result.buffer.slice(result.byteOffset, result.byteOffset + result.byteLength) as ArrayBuffer;
	}
	throw new Error("GLB exporter returned no binary data");
}

const VIEW_DIRECTIONS: Readonly<Record<ModelingView, readonly [number, number, number]>> = {
	front: [0, 0.25, 1],
	back: [0, 0.25, -1],
	left: [-1, 0.25, 0],
	right: [1, 0.25, 0],
	iso: [0.8, 0.62, 0.8],
	top: [0.001, 1, 0.001],
};

export const DEFAULT_MODELING_VIEWS: readonly ModelingView[] = ["front", "right", "back", "iso"];

/**
 * Render studio previews for the model with an offscreen WebGL renderer. Returns an empty map
 * when WebGL is unavailable (tests, software-disabled environments) so building still succeeds.
 */
export function renderModelingViews(
	object: THREE.Object3D,
	views: readonly ModelingView[] = DEFAULT_MODELING_VIEWS,
): Partial<Record<ModelingView, string>> {
	if (typeof document === "undefined") return {};
	try {
		const canvas = document.createElement("canvas");
		canvas.width = 420;
		canvas.height = 420;
		const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
		renderer.setSize(420, 420, false);
		renderer.setPixelRatio(1);
		renderer.toneMapping = THREE.ACESFilmicToneMapping;
		const scene = new THREE.Scene();
		scene.background = new THREE.Color("#0b1120");
		scene.add(new THREE.HemisphereLight(0xe2e8f0, 0x1e293b, 1.4));
		const key = new THREE.DirectionalLight(0xffffff, 2.2);
		key.position.set(4, 7, 5);
		scene.add(key);
		const rim = new THREE.DirectionalLight(0x7dd3fc, 1.1);
		rim.position.set(-5, 3, -4);
		scene.add(rim);
		const wrapper = new THREE.Group();
		const clone = object.clone(true);
		wrapper.add(clone);
		scene.add(wrapper);
		const bounds = new THREE.Box3().setFromObject(wrapper);
		const center = bounds.getCenter(new THREE.Vector3());
		const size = bounds.getSize(new THREE.Vector3());
		const radius = Math.max(0.25, size.length() * 0.5);
		wrapper.position.sub(center);
		const camera = new THREE.PerspectiveCamera(32, 1, 0.01, radius * 50 + 100);
		const distance = radius / Math.tan(THREE.MathUtils.degToRad(32 / 2)) * 1.12;
		const results: Partial<Record<ModelingView, string>> = {};
		for (const view of views) {
			const dir = VIEW_DIRECTIONS[view];
			camera.position.set(dir[0] * distance, dir[1] * distance + radius * 0.25, dir[2] * distance);
			camera.lookAt(0, 0, 0);
			camera.updateProjectionMatrix();
			renderer.render(scene, camera);
			results[view] = canvas.toDataURL("image/png");
		}
		renderer.dispose();
		return results;
	} catch {
		return {};
	}
}

/** Compose front/right/back/iso renders into one 2×2 sheet for the canvas as a consistency map. */
export async function composeQuadView(views: Partial<Record<ModelingView, string>>): Promise<string | undefined> {
	const cells = DEFAULT_MODELING_VIEWS.map((view) => views[view]).filter((value): value is string => Boolean(value));
	if (cells.length < 4) return undefined;
	if (typeof document === "undefined") return undefined;
	try {
		const loaded = await Promise.all(
			cells.map(
				(src) =>
					new Promise<HTMLImageElement>((resolve, reject) => {
						const image = new Image();
						image.onload = () => resolve(image);
						image.onerror = () => reject(new Error("preview image failed to load"));
						image.src = src;
					}),
			),
		);
		const sheet = document.createElement("canvas");
		sheet.width = 840;
		sheet.height = 840;
		const context = sheet.getContext("2d");
		if (!context) return undefined;
		context.fillStyle = "#0b1120";
		context.fillRect(0, 0, sheet.width, sheet.height);
		for (const [index, image] of loaded.entries()) {
			context.drawImage(image, (index % 2) * 420, Math.floor(index / 2) * 420, 420, 420);
		}
		return sheet.toDataURL("image/png");
	} catch {
		return undefined;
	}
}
