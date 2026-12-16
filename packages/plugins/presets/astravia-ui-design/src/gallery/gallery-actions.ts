/**
 * 画廊里会改动磁盘/宿主状态的几个动作：建、导入、导出、归档。
 *
 * 都是薄封装：真正的活儿在既有模块里（scaffoldDesign / importPackagedAstraviaDesign /
 * exportDesign / official.projects），这里只负责把「项目」这一层拼上去。
 */
import { exportDesign } from "../export/export-design";
import { importPackagedAstraviaDesign, parsePackagedAstraviaDesign } from "../export/import-design";
import { SHARE_PREVIEW_EXTENSIONS } from "../export/share-format";
import { getPluginCtx } from "../plugin-context";
import { DesignSession } from "../astravia-design/design-session";
import { sanitizeDesignName } from "../astravia-design/scaffold";

export interface CreatedDesign {
	cwd: string;
	astraviaDesignPath: string;
}

/** 项目名不能带路径分隔符（宿主 ProjectService 会拒），复用设计名的清洗规则。 */
export function toProjectName(raw: string): string {
	return sanitizeDesignName(raw);
}

/**
 * 新建：在 workspace 下建一个空项目目录。
 *
 * 落点固定在 workspace，不问用户选目录——「我想画点东西」这件事不该先经过一个
 * 文件夹选择器。目录已存在时宿主的 create 是幂等的。
 *
 * 刻意**不**预铺 `.astd`：设计稿的结构（有几屏、多大尺寸、什么主题）由用户的第一句
 * 提示词决定，agent 会照着建。先铺一份空设计只会让画廊里多出一张永远打不开内容的
 * 卡，还得让用户去删。
 */
export async function createDesignProject(rawName: string): Promise<{ cwd: string }> {
	const ctx = getPluginCtx();
	const entry = await ctx.official.projects.create(toProjectName(rawName));
	return { cwd: entry.path };
}

/** 这个文件名看起来是不是一个分享包。 */
export function isSharePackageName(fileName: string): boolean {
	const extension = fileName.split(".").pop()?.toLowerCase() ?? "";
	return (SHARE_PREVIEW_EXTENSIONS as readonly string[]).includes(extension);
}

/** 分享包文件名 → 项目名：去掉扩展名与导出时加的 `-share` 后缀。 */
export function projectNameFromShareFile(fileName: string): string {
	return toProjectName(fileName.replace(/\.(?:astravia-design-share|astravia-design)$/i, "").replace(/-share$/i, ""));
}

/**
 * 导入一个分享包：建一个同名项目，把包解到里面。
 *
 * 先解包再建项目：包坏掉时不该在磁盘上留下一个空项目。
 */
export async function importDesignPackage(fileName: string, bytes: Uint8Array): Promise<CreatedDesign> {
	const ctx = getPluginCtx();
	const packaged = parsePackagedAstraviaDesign(bytes);
	const entry = await ctx.official.projects.create(projectNameFromShareFile(fileName));
	const astraviaDesignPath = await importPackagedAstraviaDesign(ctx, packaged, entry.path, fileName);
	return { cwd: entry.path, astraviaDesignPath };
}

/**
 * 导出一份设计为 `.astravia-design-share`。
 *
 * 要一个打开状态的 DesignSession（manifest 是打包内容的一部分），所以这里临时开一个
 * 再关掉；导出本身要跑一次引擎构建，是个「点了要等」的动作，调用方负责给进度提示。
 * 落点由用户在系统另存为对话框里选，取消时返回 `null`。
 */
export async function exportDesignByPath(astraviaDesignPath: string): Promise<string | null> {
	const ctx = getPluginCtx();
	const session = new DesignSession(ctx, astraviaDesignPath);
	try {
		await session.open();
		return await exportDesign(ctx, session);
	} finally {
		session.dispose();
	}
}

/** 在系统文件管理器里显示项目目录。 */
export async function revealProject(cwd: string): Promise<void> {
	await getPluginCtx().official.shell.showItemInFolder(cwd);
}

/** 归档项目：只从侧边栏和画廊里拿走，磁盘上的目录一动不动。 */
export async function archiveProject(cwd: string): Promise<void> {
	await getPluginCtx().official.projects.archive(cwd);
}

/** 删除设计项目：移除项目下的设计与项目登记；项目里的其他文件保持不动。 */
export async function deleteDesignProject(card: {
	readonly cwd: string;
	readonly designs: readonly { readonly astraviaDesignPath: string }[];
}): Promise<void> {
	const ctx = getPluginCtx();
	for (const design of card.designs) {
		await ctx.fs.delete(design.astraviaDesignPath);
	}
	await ctx.official.projects.remove(card.cwd);
}
