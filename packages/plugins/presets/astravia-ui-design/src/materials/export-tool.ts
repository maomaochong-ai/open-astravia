/**
 * astravia_design_export：用户要「导出 PDF / 导出全部图片」时，agent 用它把设计产物落到当前目录。
 *
 * 与 astravia_design_screenshot 分工明确：那个是给模型自己看、做设计检查的（jpeg、只截视口、
 * 带机检 issues）；这个是交付给用户的文件（完整内容、原图 png / 一帧一页 PDF），
 * 不带任何检查。两者混用的代价都不小——拿导出做检查会每轮把大图写进用户目录，
 * 拿截图当交付物则拿到的是被裁掉滚动内容的缩略图。
 *
 * 截图与打包复用画布「下载素材」那条链路（materials/），区别只在落盘：画布弹另存为，
 * 这里直接写进会话的工作目录。
 */
import type { PluginContext, PluginFsApi } from "@astravia-org/plugin-sdk";
import { byCanvasOrder } from "../canvas/frame-order";
import { offscreenRasterSupported } from "../canvas/offscreen-raster";
import { bytesToBase64 } from "../shared/binary";
import {
	DESIGN_PARAMETER,
	type DesignTarget,
	describeCaptureFailure,
	frameErrorOf,
	HEADLESS_CAPTURE_UNSUPPORTED,
	resolveDesignTarget,
	withDesignPort,
} from "../astravia-design/design-target";
import { captureMaterial } from "./capture-material";
import {
	type MaterialBundle,
	type MaterialFrame,
	type MaterialKind,
	materialFileBase64,
	renderMaterials,
} from "./export-materials";

export const EXPORT_TOOL_NAME = "astravia_design_export";

interface ExportInput {
	format?: MaterialKind;
	frames?: string[];
	design?: string;
}

interface ExportToolOptions {
	scopeUse: readonly ("project" | "conversation")[];
}

/**
 * 同名已存在时加 `-2`、`-3`……，绝不覆盖：当前目录是用户自己的地方，上一次导出的
 * 文件可能已经被改过、发出去过。
 */
export async function uniquePath(fs: Pick<PluginFsApi, "stat">, stem: string, extension: string): Promise<string> {
	for (let index = 1; ; index += 1) {
		const candidate = `${index === 1 ? stem : `${stem}-${index}`}${extension}`;
		if ((await fs.stat(candidate).catch(() => null)) === null) return candidate;
	}
}

/**
 * 按导出结果写盘：PDF 一个文件直接放在当前目录；图片放进当前目录下的一个子目录——
 * 十几张 png 直接散在项目根上，用户找都不好找。
 */
export async function writeMaterials(
	fs: Pick<PluginFsApi, "stat" | "writeFile">,
	cwd: string,
	designName: string,
	bundle: MaterialBundle,
): Promise<{ path: string; files: Array<{ frame: string; path: string }> }> {
	const root = cwd.replace(/[\\/]+$/, "");
	if (bundle.kind === "pdf") {
		const path = await uniquePath(fs, `${root}/${designName}-frames`, ".pdf");
		await fs.writeFile(path, bytesToBase64(bundle.bytes), "base64");
		return { path, files: bundle.frameIds.map((frame) => ({ frame, path })) };
	}
	const directory = await uniquePath(fs, `${root}/${designName}-frames`, "");
	const files = bundle.files.map((file) => ({
		frame: file.frameId,
		path: `${directory}/${file.fileName}`,
	}));
	let cursor = 0;
	const workers = Math.min(12, bundle.files.length);
	await Promise.all(
		Array.from({ length: workers }, async () => {
			while (cursor < bundle.files.length) {
				const index = cursor;
				cursor += 1;
				const file = bundle.files[index]!;
				const targetPath = files[index]!.path;
				await fs.writeFile(targetPath, materialFileBase64(file), "base64");
			}
		}),
	);
	return { path: directory, files };
}

export function registerExportTool(ctx: PluginContext, options: ExportToolOptions): void {
	ctx.agent.registerTool<ExportInput>({
		id: "astravia-design-export",
		name: EXPORT_TOOL_NAME,
		label: "%tool.astravia_design_export%",
		description:
			"Export the design this conversation is working on as deliverable files into the current working directory: `format: \"pdf\"` writes one PDF with one page per frame; `format: \"images\"` writes one full-size PNG per frame into a `<design>-frames/` folder. Every file holds the frame's FULL content, including what scrolls below the frame's viewport. Omit `frames` to export every frame in canvas order. Existing files are never overwritten.\nExport ONE format per request, the one the user named: \"export PDF\" is `pdf` only, \"export images\" is `images` only. Never produce both in the same request — each format re-renders every frame, so doubling it doubles a slow export. If the user did not say which format, ask instead of exporting both.\nDo NOT use for design verification or to look at your own work — that is astravia_design_screenshot; this tool performs no checks and its output is not meant to be Read back.\nOnly for when the user asks to export, download or hand off the design as PDF or images.",
		parameters: {
			type: "object",
			properties: {
				format: {
					type: "string",
					enum: ["pdf", "images"],
					description: "`pdf`: one PDF, one page per frame. `images`: one PNG per frame.",
				},
				frames: {
					type: "array",
					items: { type: "string" },
					minItems: 1,
					description: "Frame ids to export, in this order. Omit to export every frame (canvas order).",
				},
				design: DESIGN_PARAMETER,
			},
			required: ["format"],
			additionalProperties: false,
		},
		scope_use: options.scopeUse,
		// 每帧至少两次真实渲染（量高度 + 按内容高度截），引擎冷启动时单次就可能吃满
		// 60s 的离屏预算并重试一次；几十帧的设计要给足。
		timeoutMs: 900_000,
		handler: async ({ host, session, trigger }) => {
			const { format, frames: requested } = trigger.input;
			if (format !== "pdf" && format !== "images") {
				return { ok: false, error: 'Pass `format`: "pdf" or "images".' };
			}
			let target: DesignTarget;
			try {
				target = await resolveDesignTarget(ctx, host.fs, session, trigger.input.design);
			} catch (error) {
				return { ok: false, error: error instanceof Error ? error.message : String(error) };
			}
			// 画布没开着这份设计时只能离屏渲染；旧宿主没有离屏能力就说清楚。
			if (!target.live && !offscreenRasterSupported()) {
				return { ok: false, error: HEADLESS_CAPTURE_UNSUPPORTED };
			}
			const live = target.live;
			const { manifest, name } = target.session;
			const byId = new Map(manifest.frames.map((frame) => [frame.id, frame]));
			let selected = [...manifest.frames].sort(byCanvasOrder);
			if (requested && requested.length > 0) {
				const unknown = requested.filter((id) => !byId.has(id));
				if (unknown.length > 0) {
					return {
						ok: false,
						error: `Unknown frame(s): ${unknown.join(", ")}. Available frames: ${manifest.frames.map((frame) => frame.id).join(", ") || "(none)"}`,
					};
				}
				selected = [...new Set(requested)].flatMap((id) => {
					const frame = byId.get(id);
					return frame ? [frame] : [];
				});
			}
			if (selected.length === 0) {
				return { ok: false, error: "This design has no frames to export yet." };
			}

			let current: string | null = null;
			let bundle: MaterialBundle | null;
			try {
				bundle = await withDesignPort(ctx, target, (port) =>
					renderMaterials({
						designName: name,
						frames: selected.map((frame): MaterialFrame => ({ id: frame.id, title: frame.title || frame.id })),
						kind: format,
						capture: (frame, imageFormat) => {
							current = frame.id;
							const entry = byId.get(frame.id);
							if (!entry) throw new Error(`frame not on canvas: ${frame.id}`);
							return captureMaterial(
								{
									port,
									frame: entry,
									// 画布内截图只是旧宿主的退路，没有画布时上面已经拦下。
									captureInCanvas: (frameId) =>
										live ? live.captureFrame(frameId) : Promise.reject(new Error(HEADLESS_CAPTURE_UNSUPPORTED)),
									frameError: (frameId) => frameErrorOf(target, frameId),
								},
								imageFormat,
							);
						},
					}),
				);
			} catch (error) {
				const reason = describeCaptureFailure(error);
				return {
					ok: false,
					retryable: true,
					error: current ? `Export failed at frame "${current}": ${reason}` : `Export failed: ${reason}`,
				};
			}
			if (!bundle) return { ok: false, error: "This design has no frames to export yet." };

			const written = await writeMaterials(host.fs, session.cwd, name, bundle);
			return {
				ok: true,
				format,
				path: written.path,
				...(format === "images" ? { files: written.files } : { pages: written.files.length }),
				frames: selected.map((frame) => frame.id),
				note: "Exported. Tell the user where the file(s) are. This is a hand-off, not a check: do not Read the exported files to inspect the design — use astravia_design_screenshot when you need to verify frames.",
			};
		},
	});
}
