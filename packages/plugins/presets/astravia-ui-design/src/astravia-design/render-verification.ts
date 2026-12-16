import type { PluginFsApi } from "@astravia-org/plugin-sdk";
import type { SourceIssue } from "./check-sources";
import { collectSources } from "./inspect";

const MAX_BATCH_FRAMES = 12;
const SHEET_MAX_EDGE = 3_000;
const SHEET_COLUMNS = 3;
const SHEET_GAP = 20;
const SHEET_PADDING = 24;
const SHEET_LABEL_HEIGHT = 34;

export interface ScreenshotSelectionInput {
	frame?: string;
	frames?: string[];
	all?: boolean;
}

export interface ScreenshotSelection {
	frameIds: string[];
	single: boolean;
}

/**
 * 单帧参数保持兼容，同时让多屏设计用一次工具调用完成捕获。
 * 三种选择方式互斥，避免 `frame` 与 `all` 同时出现时悄悄扩大验证范围。
 */
export function resolveScreenshotSelection(
	input: ScreenshotSelectionInput,
	knownFrameIds: readonly string[],
): ScreenshotSelection {
	const modes = Number(typeof input.frame === "string") + Number(Array.isArray(input.frames)) + Number(input.all === true);
	if (modes !== 1) {
		throw new Error("Pass exactly one of `frame`, `frames`, or `all: true`.");
	}
	const requested = input.all === true ? [...knownFrameIds] : Array.isArray(input.frames) ? input.frames : [input.frame ?? ""];
	const frameIds = [...new Set(requested.map((id) => id.trim().replace(/\.tsx$/, "")).filter(Boolean))];
	if (frameIds.length === 0) throw new Error("No frames were selected for capture.");
	if (frameIds.length > MAX_BATCH_FRAMES) {
		throw new Error(`A screenshot batch is limited to ${MAX_BATCH_FRAMES} frames; split this selection into smaller batches.`);
	}
	return { frameIds, single: typeof input.frame === "string" && frameIds.length === 1 };
}

/** 把 `value` 里给定的若干 `[start, end)` 区间混进同一个指纹，最后混入精确长度。 */
function hashRanges(value: string, ranges: Iterable<readonly [number, number]>): string {
	let h1 = 0x811c9dc5;
	let h2 = 0x9e3779b1;
	for (const [start, end] of ranges) {
		let index = start;
		const end4 = end - 3;
		while (index < end4) {
			const k1 = value.charCodeAt(index) | (value.charCodeAt(index + 1) << 16);
			const k2 = value.charCodeAt(index + 2) | (value.charCodeAt(index + 3) << 16);
			h1 = Math.imul(h1 ^ k1, 0x01000193);
			h2 = Math.imul(h2 ^ k2, 0x85ebca6b);
			index += 4;
		}
		while (index < end) {
			h1 = Math.imul(h1 ^ value.charCodeAt(index), 0x01000193);
			index += 1;
		}
	}

	h1 ^= h2 ^ value.length;
	h1 = Math.imul(h1 ^ (h1 >>> 16), 0x85ebca6b);
	h1 = Math.imul(h1 ^ (h1 >>> 13), 0xc2b2ae35);
	h1 ^= h1 >>> 16;
	return (h1 >>> 0).toString(16).padStart(8, "0");
}

/**
 * 小而稳定的非密码学指纹，逐字符哈希；只用于判断两次本地验证输入是否相同。
 * 源码和 issues 必须走这里：`#fff` 改成 `#000` 这类等长改动落在哪儿都得让指纹变。
 */
function contentHash(value: string): string {
	return hashRanges(value, [[0, value.length]]);
}

const IMAGE_SAMPLE_EDGE = 1024;
const IMAGE_SAMPLE_BLOCKS = 256;
const IMAGE_SAMPLE_BLOCK = 32;

/**
 * 截图 data URL 专用的抽样指纹：头尾各 1KB 加均匀分布的 256×32 字符块，再混入精确
 * 长度，2MB base64 的主线程耗时从 ~3ms 压到 <0.03ms。只回答「画面是不是没变」，
 * 压缩后的图像一处变化通常牵动长度和后续字节，抽样够用；源码不能用它。
 */
function sampledImageHash(dataUrl: string): string {
	const len = dataUrl.length;
	if (len <= IMAGE_SAMPLE_EDGE * 4) return contentHash(dataUrl);
	const tailStart = len - IMAGE_SAMPLE_EDGE;
	const stride = Math.max(IMAGE_SAMPLE_BLOCK, Math.floor((len - 2 * IMAGE_SAMPLE_EDGE) / IMAGE_SAMPLE_BLOCKS));
	const ranges: [number, number][] = [[0, IMAGE_SAMPLE_EDGE]];
	for (let start = IMAGE_SAMPLE_EDGE; start < tailStart && ranges.length <= IMAGE_SAMPLE_BLOCKS; start += stride) {
		ranges.push([start, Math.min(start + IMAGE_SAMPLE_BLOCK, tailStart)]);
	}
	ranges.push([tailStart, len]);
	return hashRanges(dataUrl, ranges);
}

/**
 * 逐帧计算验证输入：改某个页面只让它自己的截图过期；改共享 layout、component、主题
 * 或依赖则让所有使用同一运行环境的页面过期。共享源码只哈希一次，复杂度从 O(F * shared)
 * 降到 O(shared + F)。
 */
export async function designSourceFingerprints(
	fs: PluginFsApi,
	dirPath: string,
	frameIds: readonly string[],
): Promise<ReadonlyMap<string, string>> {
	const [sources, themeContent, pkgContent] = await Promise.all([
		collectSources(fs, dirPath),
		fs.readFile(`${dirPath}/theme.css`).then((result) => result.content, () => "<missing>"),
		fs.readFile(`${dirPath}/package.json`).then((result) => result.content, () => "<missing>"),
	]);
	const sourceByPath = new Map<string, string>();
	const shared: { path: string; content: string }[] = [
		{ path: "theme.css", content: themeContent },
		{ path: "package.json", content: pkgContent },
	];
	for (const source of sources) {
		sourceByPath.set(source.path, source.content);
		if (source.path === "frames/_layout.tsx" || source.path.startsWith("components/")) {
			shared.push(source);
		}
	}
	shared.sort((a, b) => a.path.localeCompare(b.path));
	const sharedFingerprint = contentHash(shared.map((source) => `${source.path}\0${source.content}`).join("\0\0"));
	const result = new Map<string, string>();
	for (const frameId of frameIds) {
		const ownPath = `frames/${frameId}.tsx`;
		const ownContent = sourceByPath.get(ownPath) ?? "<missing>";
		result.set(frameId, contentHash(`${sharedFingerprint}\0\0${ownPath}\0${ownContent}`));
	}
	return result;
}

interface CaptureRecord {
	imageFingerprint: string;
	issueFingerprint: string;
	issueCount: number;
	repeatedIssueCount: number;
	sourceFingerprint: string;
	capturedAt: number;
}

export interface CaptureObservation {
	imageUnchanged: boolean;
	repeatedIssueCount: number;
	/** 连续两次画面和 issues 都相同：继续做第三轮盲改没有信息增益。 */
	stalled: boolean;
}

const captureRecords = new Map<string, CaptureRecord>();

function captureKey(astraviaDesignPath: string, frameId: string): string {
	return `${astraviaDesignPath}\0${frameId}`;
}

function issuesFingerprint(issues: readonly SourceIssue[]): string {
	return contentHash(
		issues
			.map((issue) => `${issue.file}:${issue.line ?? ""}:${issue.rule}:${issue.message}`)
			.sort()
			.join("\n"),
	);
}

export function recordVerificationCapture(input: {
	astraviaDesignPath: string;
	frameId: string;
	dataUrl: string;
	issues: readonly SourceIssue[];
	sourceFingerprint: string;
	capturedAt: number;
}): CaptureObservation {
	const key = captureKey(input.astraviaDesignPath, input.frameId);
	const previous = captureRecords.get(key);
	const imageFingerprint = sampledImageHash(input.dataUrl);
	const issueFingerprint = issuesFingerprint(input.issues);
	const imageUnchanged = previous?.imageFingerprint === imageFingerprint;
	const repeatedIssueCount =
		input.issues.length > 0 && previous?.issueFingerprint === issueFingerprint
			? previous.repeatedIssueCount + 1
			: input.issues.length > 0
				? 1
				: 0;
	const stalled = imageUnchanged && repeatedIssueCount >= 2;
	captureRecords.set(key, {
		imageFingerprint,
		issueFingerprint,
		issueCount: input.issues.length,
		repeatedIssueCount,
		sourceFingerprint: input.sourceFingerprint,
		capturedAt: input.capturedAt,
	});
	return { imageUnchanged, repeatedIssueCount, stalled };
}

export interface RenderVerificationSummary {
	status: "not-run" | "stale" | "issues" | "partial" | "clean";
	verifiedFrames: string[];
	unverifiedFrames: string[];
	staleFrames: string[];
	issueFrames: { frame: string; issues: number; repeated: number }[];
}

export function summarizeRenderVerification(
	astraviaDesignPath: string,
	frameIds: readonly string[],
	sourceFingerprints: ReadonlyMap<string, string>,
): RenderVerificationSummary {
	const verifiedFrames: string[] = [];
	const unverifiedFrames: string[] = [];
	const staleFrames: string[] = [];
	const issueFrames: { frame: string; issues: number; repeated: number }[] = [];
	for (const frameId of frameIds) {
		const record = captureRecords.get(captureKey(astraviaDesignPath, frameId));
		if (!record) {
			unverifiedFrames.push(frameId);
			continue;
		}
		if (record.sourceFingerprint !== sourceFingerprints.get(frameId)) {
			staleFrames.push(frameId);
			continue;
		}
		verifiedFrames.push(frameId);
		if (record.issueCount > 0) {
			issueFrames.push({ frame: frameId, issues: record.issueCount, repeated: record.repeatedIssueCount });
		}
	}
	const anyRecord = frameIds.some((frameId) => captureRecords.has(captureKey(astraviaDesignPath, frameId)));
	const status: RenderVerificationSummary["status"] = !anyRecord
		? "not-run"
		: staleFrames.length > 0
			? "stale"
			: issueFrames.length > 0
				? "issues"
				: unverifiedFrames.length > 0
					? "partial"
					: "clean";
	return { status, verifiedFrames, unverifiedFrames, staleFrames, issueFrames };
}

/** 仅供测试和插件生命周期重置使用。 */
export function resetRenderVerificationState(): void {
	captureRecords.clear();
}

export interface VerificationSheetPiece {
	id: string;
	width: number;
	height: number;
	x: number;
	y: number;
}

export interface VerificationSheetPlan {
	width: number;
	height: number;
	scale: number;
	pieces: VerificationSheetPiece[];
}

/** 把多帧排成至多三列的等单元格总览，并整体缩到合理长边，避免生成巨图。 */
export function planVerificationSheet(
	frames: readonly { id: string; width: number; height: number }[],
	maxEdge = SHEET_MAX_EDGE,
): VerificationSheetPlan | null {
	if (frames.length === 0) return null;
	const valid = frames.filter((frame) => frame.width > 0 && frame.height > 0);
	if (valid.length === 0) return null;
	const columns = Math.min(SHEET_COLUMNS, Math.ceil(Math.sqrt(valid.length)));
	const rows = Math.ceil(valid.length / columns);
	const cellWidth = Math.max(...valid.map((frame) => frame.width));
	const cellHeight = Math.max(...valid.map((frame) => frame.height)) + SHEET_LABEL_HEIGHT;
	const rawWidth = SHEET_PADDING * 2 + columns * cellWidth + (columns - 1) * SHEET_GAP;
	const rawHeight = SHEET_PADDING * 2 + rows * cellHeight + (rows - 1) * SHEET_GAP;
	const scale = Math.min(1, maxEdge / Math.max(rawWidth, rawHeight));
	const pieces = valid.map((frame, index) => ({
		...frame,
		x: SHEET_PADDING + (index % columns) * (cellWidth + SHEET_GAP) + (cellWidth - frame.width) / 2,
		y: SHEET_PADDING + Math.floor(index / columns) * (cellHeight + SHEET_GAP) + SHEET_LABEL_HEIGHT,
	}));
	return {
		width: Math.max(1, Math.round(rawWidth * scale)),
		height: Math.max(1, Math.round(rawHeight * scale)),
		scale,
		pieces,
	};
}

function loadImage(dataUrl: string): Promise<HTMLImageElement | null> {
	return new Promise((resolve) => {
		const image = new Image();
		image.onload = () => resolve(image);
		image.onerror = () => resolve(null);
		image.src = dataUrl;
	});
}

/** 一张总览图替代 N 次 Read；合成失败时调用方仍可返回每张原图路径。 */
export async function composeVerificationSheet(
	frames: readonly { id: string; width: number; height: number; dataUrl: string }[],
): Promise<string | null> {
	if (typeof document === "undefined" || typeof Image === "undefined") return null;
	const loaded = await Promise.all(frames.map(async (frame) => ({ frame, image: await loadImage(frame.dataUrl) })));
	const available = loaded.filter((entry): entry is { frame: (typeof frames)[number]; image: HTMLImageElement } => Boolean(entry.image));
	const plan = planVerificationSheet(available.map((entry) => entry.frame));
	if (!plan) return null;
	const canvas = document.createElement("canvas");
	canvas.width = plan.width;
	canvas.height = plan.height;
	const context = canvas.getContext("2d");
	if (!context) return null;
	context.scale(plan.scale, plan.scale);
	context.fillStyle = "#e8edf3";
	context.fillRect(0, 0, plan.width / plan.scale, plan.height / plan.scale);
	context.font = "600 18px system-ui, sans-serif";
	context.textBaseline = "middle";
	const byId = new Map(available.map((entry) => [entry.frame.id, entry]));
	for (const piece of plan.pieces) {
		const entry = byId.get(piece.id);
		if (!entry) continue;
		context.fillStyle = "#172033";
		context.fillText(piece.id, piece.x, piece.y - SHEET_LABEL_HEIGHT / 2);
		context.fillStyle = "#ffffff";
		context.fillRect(piece.x, piece.y, piece.width, piece.height);
		context.drawImage(entry.image, piece.x, piece.y, piece.width, piece.height);
		context.strokeStyle = "rgba(23, 32, 51, 0.2)";
		context.strokeRect(piece.x, piece.y, piece.width, piece.height);
	}
	try {
		return canvas.toDataURL("image/jpeg", 0.88);
	} catch {
		return null;
	}
}
