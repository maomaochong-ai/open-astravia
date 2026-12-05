import {
	AudioLines,
	BadgeCheck,
	Blocks,
	Bot,
	Brain,
	CalendarClock,
	ChartColumn,
	Database,
	FileText,
	FolderLock,
	GitBranch,
	GitPullRequest,
	Globe,
	HardDrive,
	Image,
	KeyRound,
	Layers,
	Library,
	ListChecks,
	MonitorSmartphone,
	PanelsTopLeft,
	Plug,
	Presentation,
	Puzzle,
	Search,
	Server,
	ServerCog,
	ShieldCheck,
	Sparkles,
	SunMoon,
	Table2,
	Timer,
	TrendingUp,
	type LucideIcon,
} from "lucide-react";

/**
 * 站内图标：语义映射集中在这里，页面只按 key 取，不各自写 SVG。
 *
 * 之前这些位置是空盒子 / 圆点 / 两字母缩写（`::before` 画的），
 * 看起来像图标缺失。现在统一走 lucide-react，尺寸与描边只在这一处定义。
 */
const ICON_SIZE = 14;
const ICON_STROKE = 1.6;

export function Glyph({
	icon,
	size = ICON_SIZE,
	className,
}: {
	icon: LucideIcon;
	size?: number;
	className?: string;
}) {
	const Component = icon;
	return <Component size={size} strokeWidth={ICON_STROKE} className={className} aria-hidden="true" />;
}

/** 首屏四条卖点。 */
export const HERO_META_ICONS: Record<string, LucideIcon> = {
	开源: GitBranch,
	隐私优先: ShieldCheck,
	私有化部署: ServerCog,
	跨平台: MonitorSmartphone,
};

/** 应用截图下方的三条事实。 */
export const APPSHOT_FACT_ICONS: Record<string, LucideIcon> = {
	"同一个窗口：会话 / 文件 / 任务 / 面板": PanelsTopLeft,
	"深浅主题随系统切换": SunMoon,
	"全部在本机运行": HardDrive,
};

/** 知识库三条特性。 */
export const KB_CHIP_ICONS: Record<string, LucideIcon> = {
	资料在你这边: FolderLock,
	来源可追溯: BadgeCheck,
	越用越厚: Library,
};

/** 生态面板里的工具条。 */
export const TOOL_STACK_ICONS: Record<string, LucideIcon> = {
	Git: GitBranch,
	浏览器: Globe,
	图表: ChartColumn,
	MCP: Plug,
	数据库: Database,
	内部系统: Server,
};

/** 生态中心的两列节点。 */
export const HUB_NODE_ICONS: Record<string, LucideIcon> = {
	research: Search,
	data: ChartColumn,
	auto: Timer,
	official: BadgeCheck,
	community: Puzzle,
	custom: Sparkles,
};

/** 生态页底部的三条信任说明。 */
export const TRUST_ICONS: LucideIcon[] = [ShieldCheck, Blocks, TrendingUp];

/** 能力广场的十行能力。 */
export const MARKET_ICONS: Record<string, LucideIcon> = {
	表格整理: Table2,
	网页检索: Search,
	演示文稿: Presentation,
	语音合成: AudioLines,
	文档写作: FileText,
	"MCP 服务": Plug,
	图片生成: Image,
	数据查询: Database,
	定时任务: CalendarClock,
	代码审查: GitPullRequest,
};

/** 工具箱十五项。 */
export const TOOL_CARD_ICONS: Record<string, LucideIcon> = {
	多模型: Layers,
	"OS 级沙箱": ShieldCheck,
	子智能体: Bot,
	后台任务: Timer,
	"MCP 接入": Plug,
	"技能 Skills": Sparkles,
	深度思考: Brain,
	会话分支树: GitBranch,
	任务清单: ListChecks,
	记忆与知识库: Library,
	操作审批: KeyRound,
	文件预览: FileText,
	内置浏览器: Globe,
	"插件与 SDK": Puzzle,
	定时调度: CalendarClock,
};
