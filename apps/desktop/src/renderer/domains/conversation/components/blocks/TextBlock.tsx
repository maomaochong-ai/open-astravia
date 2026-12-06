import { connectorTokenValue, parseInputSegments } from "@shared/lib/input-tokens";
import { RendererMarkdownContent } from "@shared/components/RendererMarkdownContent";
import {
	getBuiltinMcpPresetByName,
	resolveMcpPresetIconUrl,
} from "@domains/settings/mcp/builtin-mcp-presets";
import {
	type InlineTokenAnnotation,
	type InlineTokenPiece,
	type InlineTokenSupport,
} from "@astravia-org/theme-ui/chat";
import { memo, useMemo } from "react";

interface MarkdownContentProps {
	text: string;
	/** 仅当本 block 是「正在 streaming 消息」的最后一个 text block 时为 true，
	 * 启用分块渐现效果。 */
	isStreamingTail?: boolean;
	className?: string;
	/**
	 * 用户消息传入：把 `@skill:名字` / `@绝对路径` 渲染成行内胶囊。
	 * 图片编号由调用方给（同一条消息里缩略图与胶囊必须同号）；
	 * skill 的别名与图标同理，只有宿主查得到。
	 */
	inlineTokens?: {
		getImageLabel: (path: string) => string;
		getSkill?: (name: string) => { label: string; icon?: string } | undefined;
		/** 插件的展示名与图标（`@plugin:slug`）。 */
		getPlugin?: (name: string) => { label: string; icon?: string } | undefined;
		annotations: readonly InlineTokenAnnotation[];
		getMember?: (participantId: string) => { label: string; avatar?: string; meta?: string } | undefined;
	};
	/** 用户气泡传入：网址按正文排版可换行，不被胶囊的单行截断吞掉整句。 */
	wrapLinks?: boolean;
}

/** 语法住在 shared/lib/input-tokens，theme-ui 只认结构，因此解析器由宿主注入。 */
function parseTokens(text: string): InlineTokenPiece[] {
	return parseInputSegments(text).segments.flatMap((piece): InlineTokenPiece[] => {
		if (piece.kind === "member") return [{ kind: "text", text: `@${piece.handle}` }];
		if (piece.kind === "connector") return [{ kind: "connector", name: connectorTokenValue(piece.name, piece.tool) }];
		return [piece];
	});
}

/**
 * 连接器的展示名与 logo 来自内置预设表；查不到（自定义服务、已删除的条目）就用服务名兜底。
 * theme-ui 只认一个 name，指定工具时它是 `服务名/工具名`，胶囊显示成「展示名 · 工具名」。
 */
function lookupConnector(value: string): { label: string; iconUrl?: string } {
	const slash = value.indexOf("/");
	const server = slash > 0 ? value.slice(0, slash) : value;
	const tool = slash > 0 ? value.slice(slash + 1) : "";
	const preset = getBuiltinMcpPresetByName(server);
	const iconUrl = preset ? resolveMcpPresetIconUrl(preset) : undefined;
	const label = preset?.name ?? server;
	return { label: tool ? `${label} · ${tool}` : label, ...(iconUrl ? { iconUrl } : {}) };
}

/**
 * Memo'd markdown renderer. Re-rendering is throttled upstream by rAF
 * delta batching in useSessionManager (~16fps), so we render directly
 * without internal debounce to avoid layout jumps during streaming.
 */
export const MarkdownContent = memo(function MarkdownContent({
	text,
	isStreamingTail = false,
	className,
	inlineTokens,
	wrapLinks = false,
}: MarkdownContentProps) {
	// 引用要稳定：rehype 插件数组一换，ReactMarkdown 就整树重建。
	const inlineTokenSupport = useMemo<InlineTokenSupport | undefined>(
		() =>
			inlineTokens
				? {
						parse: parseTokens,
						annotations: inlineTokens.annotations,
						getImageLabel: inlineTokens.getImageLabel,
						getConnector: lookupConnector,
						...(inlineTokens.getSkill ? { getSkill: inlineTokens.getSkill } : {}),
						...(inlineTokens.getPlugin ? { getPlugin: inlineTokens.getPlugin } : {}),
						...(inlineTokens.getMember ? { getMember: inlineTokens.getMember } : {}),
					}
				: undefined,
		[inlineTokens],
	);
	return (
		<RendererMarkdownContent
			text={text}
			isStreamingTail={isStreamingTail}
			className={className}
			{...(inlineTokenSupport ? { inlineTokens: inlineTokenSupport } : {})}
			wrapLinks={wrapLinks}
		/>
	);
});

export const TextBlockView = MarkdownContent;
