import type { PluginStorageApi } from "@astravia-org/plugin-sdk";
import type { ContentProjectCommand } from "../project/commands";
import type { ContentNode, ContentProjectDocument } from "../project/types";
import { normalizeImportedNodeData } from "../project/upstream-names";

export interface ContentCustomTemplateNode {
	readonly id: string;
	readonly kind: ContentNode["kind"];
	readonly name?: string;
	readonly purpose?: string;
	readonly data: ContentNode["data"];
}

export interface ContentCustomTemplateEdge {
	readonly source: string;
	readonly target: string;
	readonly sourceHandle?: string;
	readonly targetHandle?: string;
	readonly role?: string;
}

export interface ContentCustomTemplate {
	readonly id: string;
	readonly name: string;
	readonly createdAt: string;
	readonly aspectRatio?: string;
	readonly nodes: readonly ContentCustomTemplateNode[];
	readonly edges: readonly ContentCustomTemplateEdge[];
}

export interface ContentCustomTemplateSummary {
	readonly id: string;
	readonly name: string;
	readonly createdAt: string;
	readonly nodeCount: number;
	readonly edgeCount: number;
	readonly aspectRatio?: string;
}

const STORAGE_KEY = "custom-templates.json";
const MAX_CUSTOM_TEMPLATES = 50;

export class ContentCustomTemplateStore {
	private queue: Promise<void> = Promise.resolve();

	constructor(private readonly storage: Pick<PluginStorageApi, "readFile" | "writeFile">) {}

	async list(): Promise<ContentCustomTemplateSummary[]> {
		const templates = await this.readAll();
		return templates.map((template) => summaryOf(template));
	}

	async load(id: string): Promise<ContentCustomTemplate | undefined> {
		return (await this.readAll()).find((template) => template.id === id.trim());
	}

	async saveFromProject(name: string, project: ContentProjectDocument): Promise<ContentCustomTemplate> {
		const trimmedName = name.trim();
		if (!trimmedName) throw new Error("template name is required");
		if (project.graph.nodes.length === 0) throw new Error("canvas has no nodes to save as a template");
		const template: ContentCustomTemplate = {
			id: `custom-${crypto.randomUUID().slice(0, 8)}`,
			name: trimmedName,
			createdAt: new Date().toISOString(),
			...(findTemplateAspectRatio(project) ? { aspectRatio: findTemplateAspectRatio(project) } : {}),
			nodes: project.graph.nodes.map((node) => ({
				id: node.id,
				kind: node.kind,
				...(node.name ? { name: node.name } : {}),
				...(node.purpose ? { purpose: node.purpose } : {}),
				data: cloneTemplateNodeData(node),
			})),
			edges: project.graph.edges.map((edge) => ({
				source: edge.source,
				target: edge.target,
				...(edge.sourceHandle ? { sourceHandle: edge.sourceHandle } : {}),
				...(edge.targetHandle ? { targetHandle: edge.targetHandle } : {}),
				...(edge.role ? { role: edge.role } : {}),
			})),
		};
		const task = this.queue.then(
			() => this.writeWith(template),
			() => this.writeWith(template),
		);
		this.queue = task.then(
			() => undefined,
			() => undefined,
		);
		await task;
		return template;
	}

	async remove(id: string): Promise<boolean> {
		const templates = await this.readAll();
		const next = templates.filter((template) => template.id !== id.trim());
		if (next.length === templates.length) return false;
		await this.writeAll(next);
		return true;
	}

	async importTemplate(payload: unknown, fileName?: string): Promise<ContentCustomTemplate> {
		const template = normalizeImportedTemplate(payload, fileName);
		const task = this.queue.then(
			() => this.writeWith(template),
			() => this.writeWith(template),
		);
		this.queue = task.then(
			() => undefined,
			() => undefined,
		);
		await task;
		return template;
	}

	private async writeWith(template: ContentCustomTemplate): Promise<void> {
		const templates = await this.readAll();
		await this.writeAll([template, ...templates].slice(0, MAX_CUSTOM_TEMPLATES));
	}

	private async readAll(): Promise<ContentCustomTemplate[]> {
		try {
			const raw = await this.storage.readFile(STORAGE_KEY, "utf8");
			if (raw === null) return [];
			const parsed = JSON.parse(raw) as unknown;
			return Array.isArray(parsed) ? parsed.filter(isCustomTemplate) : [];
		} catch {
			return [];
		}
	}

	private async writeAll(templates: readonly ContentCustomTemplate[]): Promise<void> {
		await this.storage.writeFile(STORAGE_KEY, JSON.stringify(templates, null, 2), "utf8");
	}
}

export function buildCustomTemplateCommands(
	template: ContentCustomTemplate,
	project: ContentProjectDocument,
): { commands: ContentProjectCommand[]; nodeIds: string[] } {
	const baseX = project.graph.nodes.reduce(
		(maximum, node) => Math.max(maximum, node.position.x + (node.width ?? 320)),
		0,
	) + (project.graph.nodes.length > 0 ? 160 : 0);
	let prefix = `tpl-${template.id}`;
	const existingIds = new Set(project.graph.nodes.map((node) => node.id));
	while (template.nodes.some((node) => existingIds.has(`${prefix}-${node.id}`))) {
		prefix = `tpl-${template.id}-${crypto.randomUUID().slice(0, 4)}`;
	}
	const idByOldId = new Map<string, string>();
	for (const node of template.nodes) {
		idByOldId.set(node.id, `${prefix}-${node.id}`);
	}
	const commands: ContentProjectCommand[] = template.nodes.map((node, index) => ({
		type: "node.add",
		node: {
			id: idByOldId.get(node.id) ?? `${prefix}-${index}`,
			kind: node.kind,
			...(node.name ? { name: node.name } : {}),
			...(node.purpose ? { purpose: node.purpose } : {}),
			position: {
				x: baseX + (index % 3) * 380,
				y: Math.floor(index / 3) * 360,
			},
			data: remapTemplateNodeData(node.data, idByOldId, project),
			layoutOwnership: "automatic",
		},
	}));
	for (const edge of template.edges) {
		const source = idByOldId.get(edge.source);
		const target = idByOldId.get(edge.target);
		if (!source || !target) continue;
		commands.push({
			type: "edge.connect",
			id: crypto.randomUUID(),
			source,
			target,
			...(edge.sourceHandle ? { sourceHandle: edge.sourceHandle } : {}),
			...(edge.targetHandle ? { targetHandle: edge.targetHandle } : {}),
			...(edge.role ? { role: edge.role } : {}),
		});
	}
	return { commands, nodeIds: [...idByOldId.values()] };
}

function remapTemplateNodeData(
	data: ContentNode["data"],
	idByOldId: ReadonlyMap<string, string>,
	project: ContentProjectDocument,
): ContentNode["data"] {
	const next = structuredClone(data);
	if (next.promptSourceNodeId) {
		const mapped = idByOldId.get(next.promptSourceNodeId);
		if (mapped) next.promptSourceNodeId = mapped;
		else delete next.promptSourceNodeId;
	}
	if (next.inputs) {
		const assetIds = new Set(project.assets.map((asset) => asset.id));
		const mappedInputs = next.inputs.flatMap((binding) => {
			if (!assetIds.has(binding.assetId)) return [];
			const mappedSource = binding.sourceNodeId ? idByOldId.get(binding.sourceNodeId) : undefined;
			if (binding.sourceNodeId && !mappedSource) {
				const { sourceNodeId: _sourceNodeId, ...rest } = binding;
				return [rest];
			}
			return [mappedSource ? { ...binding, sourceNodeId: mappedSource } : binding];
		});
		if (mappedInputs.length > 0) next.inputs = mappedInputs;
		else delete next.inputs;
	}
	return next;
}

function cloneTemplateNodeData(node: ContentNode): ContentNode["data"] {
	const data = structuredClone(node.data);
	delete data.assetId;
	delete data.promptOptimization;
	if (data.stage3d) {
		const { snapshotUrl: _snapshotUrl, ...stage } = data.stage3d;
		data.stage3d = stage;
	}
	return data;
}

function findTemplateAspectRatio(project: ContentProjectDocument): string | undefined {
	for (const node of project.graph.nodes) {
		if (node.data.aspectRatio?.trim()) return node.data.aspectRatio.trim();
	}
	return undefined;
}

function summaryOf(template: ContentCustomTemplate): ContentCustomTemplateSummary {
	return {
		id: template.id,
		name: template.name,
		createdAt: template.createdAt,
		nodeCount: template.nodes.length,
		edgeCount: template.edges.length,
		...(template.aspectRatio ? { aspectRatio: template.aspectRatio } : {}),
	};
}

const IMPORTED_NODE_KIND: Record<string, ContentNode["kind"]> = {
	prompt: "prompt",
	text: "prompt",
	script: "script",
	director: "director",
	image: "image-generator",
	"image-generator": "image-generator",
	video: "video-generator",
	"video-generator": "video-generator",
	audio: "audio-generator",
	"audio-generator": "audio-generator",
	asset: "asset",
	output: "output",
	editor: "editor",
	stage3d: "stage3d",
};

function importedKind(kind: unknown): ContentNode["kind"] {
	return typeof kind === "string" && IMPORTED_NODE_KIND[kind] ? IMPORTED_NODE_KIND[kind] : "prompt";
}

function normalizeImportedTemplate(payload: unknown, fileName?: string): ContentCustomTemplate {
	if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
		throw new Error("template file must be a JSON object");
	}
	const record = payload as Record<string, unknown>;
	const rawNodes = Array.isArray(record.nodes)
		? record.nodes
		: Array.isArray((record.graph as { nodes?: unknown } | undefined)?.nodes)
			? ((record.graph as { nodes: unknown[] }).nodes)
			: null;
	if (!rawNodes) throw new Error("template file has no nodes");
	const nodes: ContentCustomTemplateNode[] = [];
	rawNodes.forEach((entry, index) => {
		if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return;
		const node = entry as Record<string, unknown>;
		const data =
			typeof node.data === "object" && node.data !== null && !Array.isArray(node.data)
				? (structuredClone(node.data) as ContentNode["data"])
				: ({} as ContentNode["data"]);
		const id = typeof node.id === "string" && node.id.trim() ? node.id : `node-${index + 1}`;
		const kind = importedKind(node.kind ?? node.type);
		Object.assign(data, normalizeImportedNodeData(kind, data as Record<string, unknown>));
		nodes.push({
			id,
			kind,
			...(typeof node.name === "string" && node.name.trim()
				? { name: node.name }
				: typeof node.label === "string" && node.label.trim()
					? { name: node.label }
					: {}),
			...(typeof node.purpose === "string" && node.purpose.trim() ? { purpose: node.purpose } : {}),
			data,
		});
	});
	if (nodes.length === 0) throw new Error("template file has no valid nodes");
	const rawEdges = Array.isArray(record.edges)
		? record.edges
		: Array.isArray((record.graph as { edges?: unknown } | undefined)?.edges)
			? ((record.graph as { edges: unknown[] }).edges)
			: [];
	const edges: ContentCustomTemplateEdge[] = [];
	for (const entry of rawEdges) {
		if (typeof entry !== "object" || entry === null || Array.isArray(entry)) continue;
		const edge = entry as Record<string, unknown>;
		const source = typeof edge.source === "string" ? edge.source : undefined;
		const target = typeof edge.target === "string" ? edge.target : undefined;
		if (!source || !target) continue;
		edges.push({
			source,
			target,
			...(typeof edge.sourceHandle === "string" ? { sourceHandle: edge.sourceHandle } : {}),
			...(typeof edge.targetHandle === "string" ? { targetHandle: edge.targetHandle } : {}),
			...(typeof edge.role === "string" ? { role: edge.role } : {}),
		});
	}
	const workflowTitle = (record.workflow as { title?: unknown } | undefined)?.title;
	const fallbackName =
		(fileName ?? "").replace(/\.[^.]+$/, "").trim() || "Imported template";
	const name =
		(typeof record.name === "string" && record.name.trim()) ||
		(typeof workflowTitle === "string" && workflowTitle.trim()) ||
		fallbackName;
	const aspectRatio =
		typeof record.aspectRatio === "string" && record.aspectRatio.trim()
			? record.aspectRatio.trim()
			: nodes.map((node) => node.data.aspectRatio?.trim()).find(Boolean);
	return {
		id: `custom-${crypto.randomUUID().slice(0, 8)}`,
		name,
		createdAt: new Date().toISOString(),
		...(aspectRatio ? { aspectRatio } : {}),
		nodes,
		edges,
	};
}

function isCustomTemplate(value: unknown): value is ContentCustomTemplate {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	const record = value as Record<string, unknown>;
	return (
		typeof record.id === "string" &&
		typeof record.name === "string" &&
		typeof record.createdAt === "string" &&
		Array.isArray(record.nodes) &&
		Array.isArray(record.edges)
	);
}
