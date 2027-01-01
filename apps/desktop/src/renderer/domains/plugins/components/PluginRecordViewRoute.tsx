import { ActivityPanel } from "@domains/activity-panel/components/ActivityPanel";
import { useActivityPluginScenario } from "@domains/activity-panel/hooks/useActivityPluginScenario";
import { TranscriptConversation } from "@domains/conversation/components/TranscriptConversation";
import type { PluginRecordMessage } from "@astravia-org/plugin-sdk";
import { ButtonGroup, ButtonGroupItem } from "@astravia-org/ui/button-group";
import { createConversationAgentMessage, createConversationUserMessage } from "@shared/conversation";
import { pageHeaderLeftSlotAtom, pageHeaderTitleAtom } from "@shared/store/atoms";
import { activeSessionAtom } from "@shared/store/chat-atoms";
import { pluginRecordViewsAtom } from "@shared/store/plugin-atoms";
import { useActiveSessionRuntimeIds } from "@shared/workspace/active-session-runtime";
import { createActivityWorkspace } from "@shared/workspace/activity-workspace";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useAtomValue, useSetAtom } from "jotai";
import { useCallback, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { PluginI18nBoundary, usePluginTextResolver } from "../runtime/plugin-i18n";
import { isWorkspaceViewParams } from "../runtime/workspace-view-registry";

interface PluginRecordRouteSearch {
	readonly title?: string;
	readonly params?: Readonly<Record<string, string>>;
}

function safeDecode(value: string | undefined): string | undefined {
	if (!value) return undefined;
	try {
		return decodeURIComponent(value);
	} catch {
		return value;
	}
}

function readRecordSearch(search: Record<string, unknown>): PluginRecordRouteSearch {
	const title = typeof search.title === "string" && search.title.trim() ? search.title.trim().slice(0, 200) : undefined;
	const params = isWorkspaceViewParams(search.params) ? search.params : undefined;
	return {
		...(title ? { title } : {}),
		...(params ? { params } : {}),
	};
}

/**
 * 对话区里的插件记录页：与 SessionViewerPage 同一层级的只读表面，宿主提供返回、标题、
 * 右侧活动面板和插件 i18n，插件只负责渲染 recordId 对应的记录内容。
 */
export function PluginRecordViewRoute(): JSX.Element {
	const { t } = useTranslation("chat");
	const navigate = useNavigate();
	const params = useParams({ strict: false }) as {
		pluginId?: string;
		recordType?: string;
		recordId?: string;
	};
	const search = readRecordSearch(useSearch({ strict: false }) as Record<string, unknown>);
	const views = useAtomValue(pluginRecordViewsAtom);
	const activeSession = useAtomValue(activeSessionAtom);
	const activeRuntimeIds = useActiveSessionRuntimeIds();
	const pluginScenario = useActivityPluginScenario();
	const pluginId = safeDecode(params.pluginId);
	const recordType = safeDecode(params.recordType);
	const recordId = safeDecode(params.recordId);
	const view = views.find((candidate) => candidate.pluginId === pluginId && candidate.recordType === recordType);
	const workspace = useMemo(() => {
		const cwd = activeSession?.cwd ?? null;
		return createActivityWorkspace(cwd ?? `record:${pluginId ?? "plugin"}`, cwd, activeRuntimeIds);
	}, [activeRuntimeIds, activeSession?.cwd, pluginId]);
	const renderMessageList = useCallback(
		(messages: readonly PluginRecordMessage[]) => {
			const now = Date.now();
			const items = messages.map((message, index) => {
				const timestamp = now + index;
				if (message.role === "user") {
					return createConversationUserMessage({ id: message.id, text: message.text, timestamp });
				}
				return createConversationAgentMessage({
					id: message.id,
					text: message.text,
					blocks: [{ type: "text", id: `${message.id}-text`, text: message.text }],
					phase: message.streaming ? "streaming" : "completed",
					timestamp,
				});
			});
			return (
				<TranscriptConversation
					feedKey={`plugin-record:${pluginId ?? "plugin"}:${recordType ?? "record"}:${recordId ?? ""}`}
					messages={items}
					workspace={workspace}
					isStreaming={messages.some((message) => message.streaming === true)}
				/>
			);
		},
		[pluginId, recordId, recordType, workspace],
	);
	const resolvePluginText = usePluginTextResolver();
	const resolvedPluginName = view ? resolvePluginText(view.pluginId, view.pluginName) : "";
	const title = search.title ?? (resolvedPluginName || undefined) ?? t("pluginTurn.recordFallbackTitle");
	const backLabel = t("pluginTurn.backToConversation");
	const setHeaderLeft = useSetAtom(pageHeaderLeftSlotAtom);
	const setHeaderTitle = useSetAtom(pageHeaderTitleAtom);

	useEffect(() => {
		setHeaderLeft(
			<ButtonGroup blur={false} className="no-drag">
				<ButtonGroupItem
					aria-label={backLabel}
					title={backLabel}
					icon={<span aria-hidden="true" className="icon-[solar--alt-arrow-left-linear] size-4" />}
					onClick={() => void navigate({ to: "/" })}
				/>
			</ButtonGroup>,
		);
		return () => setHeaderLeft(null);
	}, [backLabel, navigate, setHeaderLeft]);

	useEffect(() => {
		setHeaderTitle(title);
		return () => setHeaderTitle(null);
	}, [setHeaderTitle, title]);

	return (
		<div data-plugin-record-view={pluginId} className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-background">
			<div className="flex min-h-0 min-w-0 flex-1 gap-2 overflow-visible">
				<div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
					{view && pluginId && recordType && recordId ? (
						<PluginI18nBoundary pluginId={view.pluginId}>
							{(() => {
								const RecordComponent = view.component;
								return (
									<RecordComponent
										pluginId={view.pluginId}
										recordType={recordType}
										recordId={recordId}
										{...(search.params ? { params: search.params } : {})}
										renderMessageList={renderMessageList}
									/>
								);
							})()}
						</PluginI18nBoundary>
					) : (
						<div className="flex flex-1 items-center justify-center p-8 text-[13px] text-muted-foreground">
							{t("pluginTurn.recordMissing")}
						</div>
					)}
				</div>
				<ActivityPanel workspace={workspace} pluginScenario={pluginScenario ?? "conversation"} />
			</div>
		</div>
	);
}
