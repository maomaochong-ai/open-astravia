import { useTranslation } from "react-i18next";
import { parseToolSearchDetails } from "@shared/conversation/tool-search-details";
import type { ToolCallBlock } from "@shared/conversation/content-blocks";

/**
 * `tool_search` 的检索卡：这次搜索加载了哪些工具。
 *
 * 只读 `uiDetails.toolSearch`；细节缺失时返回 null，让上游回退到通用结果块——
 * 旧会话没有这份投影，不该被画成一张空卡。
 */
export function ToolSearchView({ block }: { block: ToolCallBlock }): JSX.Element | null {
	const { t } = useTranslation("chat");
	const details = parseToolSearchDetails(block.uiDetails?.toolSearch);
	if (!details) return null;
	if (details.activated.length === 0 && details.alreadyActive.length === 0) {
		return (
			<p className="text-[11px] leading-[1.5] text-muted-foreground/70">
				{t("toolSearch.empty", { count: details.totalDeferred ?? 0 })}
			</p>
		);
	}
	return (
		<div className="flex flex-col gap-2">
			{details.activated.length > 0 ? (
				<div className="flex flex-col gap-1">
					<span className="text-[11px] font-medium text-foreground/70">
						{t("toolSearch.activated", { count: details.activated.length })}
					</span>
					<ul className="flex flex-col gap-1">
						{details.activated.map((tool) => (
							<li key={tool.name} className="text-[11px] leading-[1.5] text-muted-foreground/70">
								<code className="rounded bg-muted px-1 py-0.5 font-mono text-[10px] text-foreground/80">
									{tool.name}
								</code>
								{tool.description ? <span className="ml-1.5">{tool.description}</span> : null}
							</li>
						))}
					</ul>
				</div>
			) : null}
			{details.alreadyActive.length > 0 ? (
				<div className="flex flex-col gap-1">
					<span className="text-[11px] font-medium text-foreground/70">
						{t("toolSearch.alreadyActive", { count: details.alreadyActive.length })}
					</span>
					<p className="text-[11px] leading-[1.5] text-muted-foreground/60">
						{details.alreadyActive.join(" · ")}
					</p>
				</div>
			) : null}
		</div>
	);
}
