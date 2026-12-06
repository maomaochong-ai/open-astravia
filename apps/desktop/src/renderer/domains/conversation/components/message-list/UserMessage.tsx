import type { ConversationParticipantViewModel, ConversationUserMessageViewModel } from "@shared/conversation";
import { toTokenPath } from "@shared/lib/input-tokens";
import { pathBasename } from "@shared/lib/utils";
import { filePreviewAtom } from "@shared/store/atoms";
import { Message } from "@astravia-org/theme-ui/chat/MessageView";
import { MessageLayout } from "@astravia-org/theme-ui/chat/MessageLayoutView";
import { MessageVisual } from "@astravia-org/theme-ui/chat/MessageVisualView";
import { SettingsAssistBadgeView, UserMessage as UserMessagePrimitive } from "@astravia-org/theme-ui/chat/UserMessageView";
import { useSetAtom } from "jotai";
import { memo, useMemo } from "react";
import type { MouseEventHandler, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { usePluginTokenMeta } from "../../hooks/usePluginTokenMeta";
import { useSkillTokenMeta } from "../../hooks/useSkillTokenMeta";
import { AppshotCard } from "../AppshotCard";
import { TextBlockView } from "../blocks/TextBlock";
import { MessageBrowserCapture } from "./MessageBrowserCapture";
import { MessageThumbnail } from "./MessageThumbnail";
import { isSettingsAssistTabId, projectUserMessage, userMessagePreviewSource } from "./userMessageProjection";

export interface UserMessageProps {
	message: ConversationUserMessageViewModel;
	participants?: readonly ConversationParticipantViewModel[];
	pending?: boolean;
	children?: ReactNode;
	onContextMenu?: MouseEventHandler<HTMLDivElement>;
	onActionsVisibleChange?: (visible: boolean) => void;
}

/** Content recipe only. Commands and their UI are composed by the owning extension. */
export const UserMessage = memo(function UserMessage({
	message,
	participants = [],
	pending = false,
	children,
	onContextMenu,
	onActionsVisibleChange,
}: UserMessageProps) {
	const { t } = useTranslation("chat");
	const projection = useMemo(() => projectUserMessage(message), [message]);
	const resolveSkillMeta = useSkillTokenMeta();
	const resolvePluginMeta = usePluginTokenMeta();
	const membersById = useMemo(
		() => new Map(participants.map((participant) => [participant.id, participant])),
		[participants],
	);
	const inlineTokens = useMemo(
		() => ({
			annotations: projection.inlineTokenAnnotations,
			getImageLabel: (path: string) => {
				const index = projection.imageIndexByPath.get(toTokenPath(path));
				return index ? t("inputBar.capsule.imageBadge", { index }) : pathBasename(path);
			},
			getSkill: (name: string) => resolveSkillMeta("skill", name),
			getPlugin: (name: string) => resolvePluginMeta(name),
			getMember: (participantId: string) => {
				const participant = membersById.get(participantId);
				return participant
					? {
							label: participant.name,
							...(participant.avatar ? { avatar: participant.avatar } : {}),
							...(participant.handle ? { meta: `@${participant.handle}` } : {}),
						}
					: undefined;
			},
		}),
		[
			membersById,
			projection.imageIndexByPath,
			projection.inlineTokenAnnotations,
			resolvePluginMeta,
			resolveSkillMeta,
			t,
		],
	);
	const setFilePreview = useSetAtom(filePreviewAtom);
	const hasSettingsAssistBadge = projection.settingsAssistTabId.length > 0;
	const settingsLabel = hasSettingsAssistBadge
		? t(
				isSettingsAssistTabId(projection.settingsAssistTabId)
					? (`messageList.userMessage.settingsAssist.${projection.settingsAssistTabId}` as const)
					: "messageList.userMessage.settingsAssist.unknown",
			)
		: "";
	const captures = message.browserCaptures ?? [];
	// 截图和图片同属「随这条消息发出去的图」，排在同一排缩略图里。
	const hasThumbnails = captures.length > 0 || projection.imageItems.length > 0;
	const hasFileBadges = projection.fileBadges.length > 0;
	const hasAppshot = Boolean(projection.appshot);
	const empty =
		!projection.displayText && !hasSettingsAssistBadge && !hasFileBadges && !hasThumbnails && !hasAppshot;
	// 只发了截图或附件、没写字：气泡仍然留着，免得缩略图孤零零地悬着，文案替用户说一句「请看…」。
	const attachmentOnly = !projection.displayText.trim() && (hasThumbnails || hasFileBadges || hasAppshot);
	const attachmentOnlyText = attachmentOnly
		? t(
				captures.length > 0 && projection.imageItems.length === 0 && !hasFileBadges && !hasAppshot
					? "messageList.userMessage.seeScreenshots"
					: "messageList.userMessage.seeAttachments",
			)
		: "";
	const hasBubble = Boolean(projection.displayText) || empty || attachmentOnly;

	return (
		<>
			<Message.Root>
				<MessageLayout.Outgoing asChild>
					<UserMessagePrimitive.Frame
						entryState="static"
						onContextMenu={onContextMenu}
						onActionsVisibleChange={onActionsVisibleChange}
					>
						<MessageLayout.OutgoingContent>
							{hasSettingsAssistBadge ? <SettingsAssistBadgeView label={settingsLabel} /> : null}
							{hasThumbnails ? (
								<div className="flex max-w-full justify-end gap-2 overflow-x-auto">
									{captures.map((capture) => (
										<MessageBrowserCapture key={capture.id} capture={capture} />
									))}
									{projection.imageItems.map((item, index) => (
										<MessageThumbnail
											key={item.path ?? item.url ?? `${item.name}-${index}`}
											src={userMessagePreviewSource(item)}
											alt={item.name}
											title={item.path ?? item.name}
											onOpen={() => setFilePreview({ items: [...projection.imageItems], index })}
											badge={t("inputBar.capsule.imageBadge", {
												index:
													(item.path ? projection.imageIndexByPath.get(toTokenPath(item.path)) : undefined) ??
													index + 1,
											})}
										/>
									))}
								</div>
							) : null}
							{projection.appshot ? <AppshotCard data={projection.appshot} /> : null}
							{/* 侧边操作对准气泡本身，而不是把它上方的图片、App shot 或文件徽标一起算进去；
							    没有气泡时退回按整条消息居中。 */}
							{hasBubble ? (
								<div
									className={`relative flex max-w-full flex-col items-end ${hasThumbnails || hasAppshot || hasSettingsAssistBadge ? "mt-2" : ""}`}
								>
									{projection.displayText && !attachmentOnly ? (
										<MessageVisual.OutgoingBubble
											className={`cursor-text ${pending ? "ring-1 ring-primary/40" : ""}`}
											style={{ wordBreak: "break-word" }}
										>
											<UserMessagePrimitive.Text
												contentKey={projection.displayText}
												entryState="static"
												expandLabel={t("messageList.userMessage.expand")}
											>
												<TextBlockView
													text={projection.displayText}
													inlineTokens={inlineTokens}
													wrapLinks
													className="max-w-full overflow-x-auto [overflow-wrap:anywhere] [&_code]:break-all"
												/>
											</UserMessagePrimitive.Text>
										</MessageVisual.OutgoingBubble>
									) : null}
									{attachmentOnly ? (
										<MessageVisual.OutgoingBubble className={pending ? "ring-1 ring-primary/40" : undefined}>
											{attachmentOnlyText}
										</MessageVisual.OutgoingBubble>
									) : null}
									{empty ? (
										<MessageVisual.OutgoingBubble
											className="cursor-text"
											style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}
										>
											{"\u2026"}
										</MessageVisual.OutgoingBubble>
									) : null}
									{children}
								</div>
							) : null}
							{hasFileBadges ? (
								<div className="mt-1 flex flex-wrap justify-end gap-1">
									{projection.fileBadges.map((file) => {
										const name = pathBasename(file);
										return (
											<button
												key={file}
												type="button"
												className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary transition-colors hover:bg-primary/20"
												title={file}
												onClick={() => setFilePreview({ name, path: file })}
											>
												<span className="icon-[solar--file-linear] h-3 w-3" />
												{name}
											</button>
										);
									})}
								</div>
							) : null}
							{hasBubble ? null : children}
						</MessageLayout.OutgoingContent>
					</UserMessagePrimitive.Frame>
				</MessageLayout.Outgoing>
			</Message.Root>
		</>
	);
});
