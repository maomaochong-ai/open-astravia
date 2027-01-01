import type { PluginConversationTurn } from "@astravia-org/plugin-sdk";
import { MessageLayout } from "@astravia-org/theme-ui/chat/MessageLayoutView";
import { Message } from "@astravia-org/theme-ui/chat/MessageView";
import { RendererMarkdownContent } from "@shared/components/RendererMarkdownContent";
import type { ActivityTabKey } from "@shared/lib/project-profile";
import { openOrRestoreActivityTabAtom } from "@shared/store/atoms";
import { useSetAtom } from "jotai";
import { memo, useContext } from "react";
import { useTranslation } from "react-i18next";
import { ConversationFeedContext } from "../../conversation-view/feed";

const SOURCE_ICON: Record<PluginConversationTurn["source"], string> = {
	voice: "icon-[solar--microphone-3-linear]",
	text: "icon-[solar--keyboard-linear]",
	suggestion: "icon-[solar--stars-linear]",
};

/** 纯控制类指令只留在活动面板，不在对话区留下结果卡片。 */
const UTILITY_ACTION_KINDS = new Set(["agent_stop", "ui_settings", "ui_activity"]);

function isUtilityTurn(turn: PluginConversationTurn): boolean {
	return (
		turn.actions.length > 0 &&
		turn.actions.every((action) => action.kind !== undefined && UTILITY_ACTION_KINDS.has(action.kind))
	);
}

function artifactName(artifact: NonNullable<PluginConversationTurn["artifacts"]>[number]): string {
	if (artifact.name?.trim()) return artifact.name.trim();
	if (artifact.path?.trim()) return artifact.path.trim().split(/[\\/]/).pop() ?? artifact.path.trim();
	return "artifact";
}

function markdownLabel(value: string): string {
	return value.replace(/([\\\[\]])/g, "\\$1");
}

/**
 * 千里眼只在任务结束时发布最终结果卡片：运行中的中间态属于活动面板，
 * 历史里遗留的 cancelled / 空卡片也不再展示，避免回复下方残留旧摘要。
 */
function isVisibleFarsightTurn(turn: PluginConversationTurn): boolean {
	if (turn.status !== "done" && turn.status !== "partial" && turn.status !== "failed") return false;
	if (isUtilityTurn(turn)) return false;
	return turn.reply.trim().length > 0 || (turn.artifacts?.length ?? 0) > 0 || Boolean(turn.error?.trim());
}

export const PluginTurnCard = memo(function PluginTurnCard({
	turn,
}: {
	turn: PluginConversationTurn;
}): JSX.Element | null {
	const { t } = useTranslation("chat");
	const feed = useContext(ConversationFeedContext);
	const openActivityTab = useSetAtom(openOrRestoreActivityTabAtom);
	const reply = turn.reply.trim();
	if (turn.pluginId === "farsight" && !isVisibleFarsightTurn(turn)) return null;
	const pluginName = turn.pluginId === "farsight" ? t("pluginTurn.farsight") : turn.pluginId;
	const failed = turn.status === "failed" || turn.status === "partial";
	const statusTone =
		turn.status === "running"
			? "text-[#2dd4bf]"
			: turn.status === "done"
				? "text-[#34d399]"
				: turn.status === "partial"
					? "text-[#fbbf24]"
					: turn.status === "failed"
						? "text-[#f87171]"
						: "text-[var(--muted-foreground)]";
	const artifacts = turn.artifacts ?? [];
	const linkedArtifacts = artifacts.filter((artifact) => artifact.path?.trim());
	const plainArtifacts = artifacts.filter((artifact) => !artifact.path?.trim());
	const artifactMarkdown = linkedArtifacts
		.map((artifact) => `- [${markdownLabel(artifactName(artifact))}](<${artifact.path?.trim()}>)`)
		.join("\n");
	// 独立记录/只读会话视图（如会话查看器）本身已带活动面板，不再重复提供打开面板按钮。
	const isReadOnlyFeed = !feed?.capabilities.userMessageCommands;
	const canOpenPanel = Boolean(feed) && !isReadOnlyFeed && turn.pluginId === "farsight";
	const recordRef = turn.recordRef;
	const openRecord = (): void => {
		if (!recordRef) return;
		const search = recordRef.title ? `?title=${encodeURIComponent(recordRef.title)}` : "";
		window.location.hash = `#/record/${encodeURIComponent(turn.pluginId)}/${encodeURIComponent(recordRef.recordType)}/${encodeURIComponent(recordRef.recordId)}${search}`;
	};

	return (
		<Message.Root>
			<MessageLayout.Incoming
				data-plugin-turn={turn.id}
				data-plugin-turn-status={turn.status}
				className="group/plugin-turn flex w-full flex-col gap-2 rounded-xl bg-card p-3 text-card-foreground"
			>
				<MessageLayout.IncomingSurface>
					<MessageLayout.Header className="mb-1.5">
						<MessageLayout.HeaderLeading asChild>
							<span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#f5b82e]/15 text-[#f5b82e]">
								<span className="icon-[tabler--eye-spark] h-3.5 w-3.5" />
							</span>
						</MessageLayout.HeaderLeading>
						<span className="truncate text-[13px] font-semibold text-foreground/80">{pluginName}</span>
						<span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[var(--foreground)]/[0.05] px-1.5 py-0.5 text-[11px] text-[var(--muted-foreground)]">
							<span className={`${SOURCE_ICON[turn.source]} h-3 w-3`} />
							{t(`pluginTurn.source.${turn.source}`)}
						</span>
						<span
							className={`ml-auto inline-flex shrink-0 items-center gap-1 text-[11px] font-medium ${statusTone}`}
						>
							{t(`pluginTurn.status.${turn.status}`)}
						</span>
					</MessageLayout.Header>

					<div
						className="line-clamp-2 text-[12px] leading-5 break-words text-[var(--muted-foreground)]"
						title={turn.goal}
					>
						<span className="font-medium">{t("pluginTurn.instruction")}</span>
						{turn.goal}
					</div>

					{reply.length > 0 && (
						<div className="mt-2 text-[14px] leading-[1.6] text-foreground">
							<RendererMarkdownContent text={turn.reply} className="text-[14px] leading-[1.6]" />
						</div>
					)}

					{failed && turn.error && (
						<div className="mt-2 flex items-start gap-1.5 rounded-lg bg-[#f87171]/10 px-2.5 py-2 text-[11px] text-[#f87171]">
							<span className="icon-[solar--danger-circle-linear] mt-0.5 h-3.5 w-3.5 shrink-0" />
							<span className="break-words">{turn.error}</span>
						</div>
					)}

					{artifactMarkdown.length > 0 && (
						<div className="mt-2 text-[13px] leading-[1.6]">
							<RendererMarkdownContent text={artifactMarkdown} className="text-[13px] leading-[1.6]" />
						</div>
					)}
					{plainArtifacts.length > 0 && (
						<div className="mt-1.5 flex flex-wrap gap-1.5">
							{plainArtifacts.map((artifact, index) => (
								<span
									key={`${artifactName(artifact)}-${index}`}
									className="inline-flex max-w-full items-center gap-1 text-[12px] text-[var(--muted-foreground)]"
								>
									<span className="icon-[solar--document-text-linear] h-3 w-3 shrink-0" />
									<span className="truncate">{artifactName(artifact)}</span>
								</span>
							))}
						</div>
					)}

					{recordRef ? (
						<div className="mt-2 flex items-center justify-end">
							<button
								type="button"
								data-plugin-record-open={recordRef.recordId}
								onClick={openRecord}
								className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[var(--primary)] px-2.5 py-1 text-[11px] font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90"
							>
								{t("pluginTurn.openRecord")}
								<span className="icon-[solar--alt-arrow-right-linear] h-3 w-3" />
							</button>
						</div>
					) : canOpenPanel && feed ? (
						<div className="mt-2 flex items-center justify-end">
							<button
								type="button"
								onClick={() =>
									openActivityTab({
										workspaceId: feed.workspace.id,
										key: "plugin:farsight:activity" as ActivityTabKey,
									})
								}
								className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[var(--foreground)]/[0.06] px-2 py-1 text-[11px] font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--foreground)]/[0.11]"
							>
								{t("pluginTurn.openPanel")}
								<span className="icon-[solar--arrow-right-up-linear] h-3 w-3" />
							</button>
						</div>
					) : null}
				</MessageLayout.IncomingSurface>
			</MessageLayout.Incoming>
		</Message.Root>
	);
});
