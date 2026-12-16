/**
 * 一份设计当前的全部机检结果，给工具返回和轮次兜底共用。
 *
 * 拆出来是因为 astravia_design_status 和 astravia_design_screenshot 要的是同一份东西：前者一次看全，
 * 后者只挑当前这一帧的。放在 tools.ts 里私有也行，但收集逻辑本身与工具无关。
 *
 * 这是 agent 拿到机检结果的唯一入口——插件不会在轮次结束主动发消息提醒它（那个
 * 机制删掉了：一轮结束却又冒出一条消息，观感上是 agent 自说自话又跑了起来）。所以
 * 「写完就截图」这条纪律只能靠 SKILL.md 立，见那里的 Done 定义。
 */
import type { PluginContext } from "@astravia-org/plugin-sdk";
import { checkSources, type SourceFile, type SourceIssue } from "./check-sources";
import { checkSyntax } from "./check-syntax";
import { readDirectionIssues } from "../direction/direction-file";
import { readDesignDependencies } from "./design-package";

/**
 * 按 (fs, dirPath) 合并并发在途的源码收集：astravia_design_status / astravia_design_screenshot 同时跑
 * inspectIssues 与 designSourceFingerprints 时只并发读一遍，结束后立即释放，
 * 避免紧接着的源码编辑读到过期缓存。
 */
const inFlightSources = new WeakMap<PluginContext["fs"], Map<string, Promise<SourceFile[]>>>();

async function readSourcesFromDisk(fs: PluginContext["fs"], dirPath: string): Promise<SourceFile[]> {
	const dirs = ["frames", "components"] as const;
	const dirEntries = await Promise.all(
		dirs.map(async (dir) => {
			try {
				const entries = await fs.readDir(`${dirPath}/${dir}`);
				return entries
					.filter((entry) => !entry.isDirectory && entry.name.endsWith(".tsx"))
					.map((entry) => ({ relPath: `${dir}/${entry.name}`, fullPath: entry.path }));
			} catch {
				// components/ 可以不存在
				return [];
			}
		}),
	);
	const targets = dirEntries.flat();
	if (targets.length === 0) return [];
	const results = await Promise.all(
		targets.map(async (target): Promise<SourceFile | null> => {
			try {
				const { content } = await fs.readFile(target.fullPath);
				return { path: target.relPath, content };
			} catch {
				// 读不到就跳过：这条链路只做检查，不该因为一个文件失败而整体报错
				return null;
			}
		}),
	);
	return results.filter((entry): entry is SourceFile => entry !== null);
}

/** 送进机检的全部设计源码：画框与共享组件。 */
export function collectSources(fs: PluginContext["fs"], dirPath: string): Promise<SourceFile[]> {
	let byDir = inFlightSources.get(fs);
	if (!byDir) {
		byDir = new Map();
		inFlightSources.set(fs, byDir);
	}
	const existing = byDir.get(dirPath);
	if (existing) return existing;
	const dirMap = byDir;
	const pending = readSourcesFromDisk(fs, dirPath).finally(() => {
		if (dirMap.get(dirPath) === pending) dirMap.delete(dirPath);
	});
	dirMap.set(dirPath, pending);
	return pending;
}

/**
 * 语法错在前，风格违规在后。
 *
 * 顺序不是排版问题——语法错意味着那一帧压根没在渲染，排在一条 hex 颜色后面会被
 * 当成同一量级的建议。源码收集与其它读取并发跑完后，把已读源码传给 checkSyntax
 * 做指纹命中缓存，未改动时跳过 node 子进程冷启动。
 */
export async function inspectIssues(
	ctx: PluginContext,
	fs: PluginContext["fs"],
	dirPath: string,
): Promise<SourceIssue[]> {
	const sourcesPromise = collectSources(fs, dirPath);
	const [files, themeCss, dependencies, designIssues] = await Promise.all([
		sourcesPromise,
		readThemeCss(fs, dirPath),
		readDesignDependencies(fs, dirPath),
		readDirectionIssues(fs, dirPath),
	]);
	const syntaxIssues = await checkSyntax(ctx, dirPath, files);
	const ruleIssues = checkSources(files, themeCss, dependencies);
	return [...syntaxIssues, ...designIssues, ...ruleIssues];
}

/** 设计的 theme.css，用于判定颜色 token 是否声明过。读不到返回 null（该项检查随之关闭）。 */
async function readThemeCss(fs: PluginContext["fs"], dirPath: string): Promise<string | null> {
	try {
		const { content } = await fs.readFile(`${dirPath}/theme.css`);
		return content;
	} catch {
		return null;
	}
}
