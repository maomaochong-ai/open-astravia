import { OrphanRemoteProjectGuard } from "@domains/project/components/orphan-remote/OrphanRemoteProjectGuard";
import { StandaloneTabs } from "@domains/activity-panel/components/StandaloneTabs";
import { pageHeaderLeftSlotAtom, pageHeaderRightSlotAtom } from "@shared/store/atoms";
import { chatDockModeAtom } from "@shared/store/chat-dock-atoms";
import { standaloneActivityActiveAtom } from "@shared/store/standalone-activity-atoms";
import { decodeNewSessionCwd } from "@shared/app-shell/new-session-route";
import { useSearch } from "@tanstack/react-router";
import { useThemeSurface } from "@astravia-org/theme-sdk/appearance";
import { useAtomValue, useSetAtom } from "jotai";
import { type ReactNode, useCallback, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { SessionHeaderCrumb } from "./SessionHeaderCrumb";
import { ChatDock } from "./chat-view/ChatDock";
import { NewSessionHeaderActions } from "./new-session/NewSessionHeaderActions";
import { NewSessionPageView } from "./new-session/NewSessionPageView";
import { useNewSessionPageModel } from "./new-session/useNewSessionPageModel";

export function NewSessionPage(): JSX.Element {
	const search = useSearch({ strict: false }) as { cwd?: string };
	// 走 decodeNewSessionCwd 而不是裸 decodeURIComponent：外部深链的编码可能损坏，
	// 裸解码会在这里抛错、整页打不开；helper 统一退回原串。
	return (
		<OrphanRemoteProjectGuard cwd={decodeNewSessionCwd(search.cwd) ?? null}>
			<NewSessionPageContent />
		</OrphanRemoteProjectGuard>
	);
}

function NewSessionPageContent(): JSX.Element {
	const surface = useThemeSurface("chat.newSessionPage");
	const { t } = useTranslation("project");
	const { t: tChat } = useTranslation("chat");
	const model = useNewSessionPageModel();
	const setHeaderLeftSlot = useSetAtom(pageHeaderLeftSlotAtom);
	const setHeaderRightSlot = useSetAtom(pageHeaderRightSlotAtom);
	const covered = useAtomValue(standaloneActivityActiveAtom) !== null;
	const docked = useAtomValue(chatDockModeAtom) !== null;
	const wrapInputBar = useCallback(
		(inputBar: ReactNode) => (
			<ChatDock
				composer={inputBar}
				feed={
					docked ? (
						<div className="px-4 py-6 text-center text-xs text-muted-foreground">
							{tChat("chatDock.newSessionHint")}
						</div>
					) : null
				}
			/>
		),
		[docked, tChat],
	);

	const headerActions = useMemo(
		() => (
			<NewSessionHeaderActions
				activityOpen={model.activityOpen}
				onToggleActivity={model.onToggleActivity}
				onTogglePin={model.onTogglePin}
				panelTitle={model.panelTitle}
				pinTitle={model.pinTitle}
				pinned={model.pinned}
				cwd={model.cwd}
				standalone={model.standaloneMode}
			/>
		),
		[
			model.activityOpen,
			model.onToggleActivity,
			model.onTogglePin,
			model.panelTitle,
			model.pinTitle,
			model.pinned,
			model.cwd,
			model.standaloneMode,
		],
	);

	useEffect(() => {
		setHeaderRightSlot(headerActions);
		return () => setHeaderRightSlot(null);
	}, [headerActions, setHeaderRightSlot]);

	const crumbCwd = model.activityPanelCwd;
	useEffect(() => {
		setHeaderLeftSlot(
			<StandaloneTabs
				sessionTitle={model.contextLabel}
				sessionCrumb={<SessionHeaderCrumb cwd={crumbCwd} inTab />}
				sessionLabel={t("standalone.newSession")}
			/>,
		);
		return () => setHeaderLeftSlot(null);
	}, [crumbCwd, model.contextLabel, setHeaderLeftSlot, t]);

	return (
		<NewSessionPageView
			{...model}
			covered={covered}
			docked={docked}
			wrapInputBar={wrapInputBar}
			className={surface?.rootClassName}
		/>
	);
}
