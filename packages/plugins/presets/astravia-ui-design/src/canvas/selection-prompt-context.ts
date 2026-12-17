import { definePluginPromptContext, type PluginPromptAttachment } from "@astravia-org/plugin-sdk";
import type { AstraviaDesignFrameEntry } from "../astravia-design/manifest-types";
import type { SelectedElementPayload } from "./bridge-client";

export const DESIGN_SELECTION_PROMPT_ATTACHMENT_ID = "astravia-ui-design:canvas-selection";
const DESIGN_SELECTION_CONTEXT_SCHEMA = "astravia.ui-design.canvas-selection";
const DESIGN_SELECTION_CONTEXT_VERSION = 1;

const MAX_ELEMENT_TEXT_CHARS = 200;
const MAX_ELEMENT_CLASSES_CHARS = 300;

/**
 * 随附件一起进入 hidden context 的操作说明。
 *
 * 这是轻量直连对话版：不预截画布图，也不写 `.notes.json`。agent 拿到的是用户发送那一刻
 * 画布上的真实选中结构（含编译期注入的 `element.source` 文件行号），直接改对应源码即可。
 */
const DESIGN_SELECTION_INSTRUCTION = [
	"The user sent this message from the chat composer while selecting frame(s) or an element on the Astravia UI Design canvas.",
	"The attached structured context reflects what was selected at send time (lightweight structure only, no pre-captured screenshot).",
	"If `selection.element.source` is present (`file:line` relative to `design.sourcesDir`), start from that source location; if it points into `components/`, note that editing it affects every frame using that component.",
	"Edit the design sources directly per the astravia-ui-design skill — saves hot-reload the canvas. Call `astravia_design_screenshot` when you need visual inspection or verification.",
	"This is an ordinary chat message, not a canvas note — reply directly in chat and do not try to resolve it via `astravia_design_notes`.",
].join(" ");

export interface DesignSelectionFrameEntry {
	id: string;
	title: string;
	/** Absolute path of the frame's tsx. */
	file: string;
	width: number;
	height: number;
}

export interface DesignSelectionElementEntry {
	frameId: string;
	tag: string;
	domPath: string;
	/** Compile-time instrumented `file:line`, relative to `design.sourcesDir`. */
	source?: string;
	classes?: string;
	text?: string;
	renderedWidth: number;
	renderedHeight: number;
}

export interface DesignSelectionPromptPayload {
	format: "astravia.ui-design.canvas-selection";
	schemaVersion: 1;
	design: {
		document: string;
		sourcesDir: string;
	};
	selection: {
		frameIds: string[];
		frames: DesignSelectionFrameEntry[];
		element?: DesignSelectionElementEntry;
	};
}

export interface DesignSelectionAttachmentInput {
	/** Absolute `.astd` path. */
	astraviaDesignPath: string;
	/** Absolute sidecar / design directory; frame `file` is resolved under it. */
	dirPath: string;
	/** Selected frames in canvas order. */
	frames: readonly AstraviaDesignFrameEntry[];
	/** Set when the user selected a DOM element inside one of `frames`. */
	element: { frameId: string; payload: SelectedElementPayload } | null;
	label: string;
	/** Per-entry labels rendered by the input bar. */
	labels: readonly string[];
}

function normalizeInlineText(value: string, maxChars: number): string | undefined {
	const collapsed = value.replace(/\s+/g, " ").trim();
	if (!collapsed) return undefined;
	if (collapsed.length <= maxChars) return collapsed;
	return `${collapsed.slice(0, maxChars - 1)}…`;
}

function resolveFrameFilePath(dirPath: string, relativeFile: string): string {
	const base = dirPath.replace(/[\\/]+$/, "");
	const rel = relativeFile.replace(/^[\\/]+/, "");
	return base ? `${base}/${rel}` : rel;
}

/**
 * 为输入框胶囊生成展示标签。
 *
 * - 元素选中：单个胶囊（`tag · 画框名`），避免把画框与元素拆成两枚都带关闭按钮的胶囊。
 * - 多选画框：逐个展示画框名，重名画框追加 `(${id})` 防止渲染 key 冲突。
 */
export function buildDesignSelectionLabels(options: {
	frames: readonly AstraviaDesignFrameEntry[];
	element: { frameId: string; payload: SelectedElementPayload } | null;
	formatElement(tag: string, frameName: string): string;
	formatFrames(count: number): string;
}): { label: string; labels: string[] } {
	const { frames, element, formatElement, formatFrames } = options;
	if (frames.length === 0) return { label: "", labels: [] };

	if (element) {
		const targetFrame = frames.find((frame) => frame.id === element.frameId) ?? frames[0];
		const frameName = targetFrame.title?.trim() || targetFrame.id;
		const tag = element.payload.tag.trim() || "element";
		const entry = formatElement(tag, frameName);
		return { label: entry, labels: [entry] };
	}

	const rawNames = frames.map((frame) => frame.title?.trim() || frame.id);
	const counts = new Map<string, number>();
	for (const name of rawNames) {
		counts.set(name, (counts.get(name) ?? 0) + 1);
	}
	const labels = frames.map((frame, index) => {
		const name = rawNames[index];
		return (counts.get(name) ?? 0) > 1 ? `${name} (${frame.id})` : name;
	});
	const label = labels.length === 1 ? labels[0] : formatFrames(labels.length);
	return { label, labels };
}

export function designSelectionSignature(
	frameIds: readonly string[],
	element: { frameId: string; domPath: string } | null,
): string {
	return `${frameIds.join(",")}\u0000${element ? `${element.frameId}:${element.domPath}` : ""}`;
}

/**
 * 把画布当前选中打包为轻量 sticky 附件，供左侧会话输入框直接携带。
 */
export function createDesignSelectionPromptAttachment(
	input: DesignSelectionAttachmentInput,
): PluginPromptAttachment<DesignSelectionPromptPayload> | null {
	if (input.frames.length === 0) return null;
	const label = input.label.trim();
	const labels = input.labels.map((entry) => entry.trim()).filter((entry) => entry.length > 0);
	if (!label && labels.length === 0) return null;

	const frameEntries: DesignSelectionFrameEntry[] = input.frames.map((frame) => ({
		id: frame.id,
		title: frame.title?.trim() || frame.id,
		file: resolveFrameFilePath(input.dirPath, frame.file),
		width: frame.width,
		height: frame.height,
	}));
	const frameIdSet = new Set(frameEntries.map((frame) => frame.id));

	let elementEntry: DesignSelectionElementEntry | undefined;
	if (input.element && frameIdSet.has(input.element.frameId)) {
		const { payload } = input.element;
		const source = payload.source?.trim() || undefined;
		const classes = normalizeInlineText(payload.classes, MAX_ELEMENT_CLASSES_CHARS);
		const text = normalizeInlineText(payload.text, MAX_ELEMENT_TEXT_CHARS);
		elementEntry = {
			frameId: input.element.frameId,
			tag: payload.tag,
			domPath: payload.domPath,
			...(source ? { source } : {}),
			...(classes ? { classes } : {}),
			...(text ? { text } : {}),
			renderedWidth: Math.round(payload.rect.width),
			renderedHeight: Math.round(payload.rect.height),
		};
	}

	const payload: DesignSelectionPromptPayload = {
		format: "astravia.ui-design.canvas-selection",
		schemaVersion: 1,
		design: {
			document: input.astraviaDesignPath,
			sourcesDir: input.dirPath,
		},
		selection: {
			frameIds: frameEntries.map((frame) => frame.id),
			frames: frameEntries,
			...(elementEntry ? { element: elementEntry } : {}),
		},
	};

	return {
		id: DESIGN_SELECTION_PROMPT_ATTACHMENT_ID,
		label: label || labels[0],
		labels: labels.length > 0 ? labels : [label],
		icon: "icon-[solar--widget-2-linear]",
		lifecycle: "sticky",
		instructions: [DESIGN_SELECTION_INSTRUCTION],
		context: definePluginPromptContext({
			schema: DESIGN_SELECTION_CONTEXT_SCHEMA,
			version: DESIGN_SELECTION_CONTEXT_VERSION,
			payload,
		}),
	};
}

export function isCurrentDesignSelectionPromptAttachment(
	current: PluginPromptAttachment | null,
	next: PluginPromptAttachment<DesignSelectionPromptPayload>,
): boolean {
	if (current?.id !== next.id) return false;
	if (current.lifecycle !== next.lifecycle) return false;
	if (current.label !== next.label) return false;
	if ((current.labels ?? []).join("\u0001") !== (next.labels ?? []).join("\u0001")) return false;
	if ((current.instructions ?? []).join("\u0001") !== (next.instructions ?? []).join("\u0001")) return false;
	if (
		current.context?.schema !== DESIGN_SELECTION_CONTEXT_SCHEMA ||
		current.context.version !== DESIGN_SELECTION_CONTEXT_VERSION
	) {
		return false;
	}
	return JSON.stringify(current.context.payload) === JSON.stringify(next.context?.payload);
}
