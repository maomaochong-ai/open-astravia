import { useProjectActions } from "@domains/project/hooks/useProjects";
import { resolveSessionOpenTarget } from "@domains/project/hooks/session-open-target";
import { i18n } from "@shared/i18n";
import {
	openSessionFnRef,
	type SessionInfo,
	sessionDisplayLabel,
	sessionsMapAtom,
} from "@shared/store/atoms";
import { revealSessionTab } from "@shared/store/standalone-activity-atoms";
import { showToast } from "@shared/store/toast-atoms";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuTrigger,
} from "@astravia-org/ui";
import { useNavigate } from "@tanstack/react-router";
import { useAtomValue, useStore } from "jotai";
import { type JSX, type MouseEvent, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";

/** 项目内会话下拉：列出同一项目下的其他会话，选中后切换过去。 */
export function ProjectSessionSwitcher({
	projectCwd,
	projectName,
	currentSessionPath,
}: {
	readonly projectCwd: string;
	readonly projectName: string;
	readonly currentSessionPath?: string;
}): JSX.Element {
	const { t } = useTranslation("chat");
	const store = useStore();
	const navigate = useNavigate();
	const sessionsMap = useAtomValue(sessionsMapAtom);
	const { loadSessions } = useProjectActions();
	const sessions = useMemo(() => {
		const list = (sessionsMap.get(projectCwd) ?? [])
			.filter((session) => resolveSessionOpenTarget([session], session.path) !== "unavailable")
			.slice()
			.sort((left, right) => right.modifiedAt - left.modifiedAt);
		return list;
	}, [projectCwd, sessionsMap]);

	const stopCapsuleClick = useCallback((event: MouseEvent) => {
		event.stopPropagation();
	}, []);

	const openSession = useCallback(
		(session: SessionInfo) => {
			const target = resolveSessionOpenTarget(sessions, session.path);
			if (target === "unavailable") {
				showToast({ variant: "warning", message: i18n.t("chat:session.unavailableNotice") });
				return;
			}
			if (target === "viewer") {
				void navigate({ to: "/viewer/$path", params: { path: encodeURIComponent(session.path) } });
				return;
			}
			revealSessionTab(session.path, store);
			if (session.path === currentSessionPath) return;
			void openSessionFnRef.current?.(projectCwd, session.path);
		},
		[currentSessionPath, navigate, projectCwd, sessions, store],
	);

	const label = t("sessionSwitcher.trigger", { name: projectName });
	return (
		<DropdownMenu onOpenChange={(open) => open && void loadSessions(projectCwd).catch(() => undefined)}>
			<DropdownMenuTrigger asChild>
				<button
					type="button"
					title={label}
					aria-label={label}
					onClick={stopCapsuleClick}
					className="no-drag pointer-events-auto relative z-10 -mx-0.5 flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground outline-none transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:bg-foreground/10 focus-visible:text-foreground data-[state=open]:bg-foreground/10 data-[state=open]:text-foreground"
				>
					<span aria-hidden className="icon-[mdi--chevron-down] h-3.5 w-3.5" />
				</button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="start" className="max-h-80 w-64">
				<DropdownMenuLabel className="truncate">{t("sessionSwitcher.title", { name: projectName })}</DropdownMenuLabel>
				{sessions.length === 0 ? (
					<div className="px-2 py-1.5 text-[12px] text-muted-foreground">{t("sessionSwitcher.empty")}</div>
				) : (
					sessions.map((session) => {
						const sessionLabel = sessionDisplayLabel(session);
						const current = session.path === currentSessionPath;
						return (
							<DropdownMenuItem
								key={session.path}
								textValue={sessionLabel}
								onSelect={() => openSession(session)}
							>
								<span className="min-w-0 flex-1 truncate">{sessionLabel}</span>
								{current ? (
									<span className="shrink-0 text-[11px] text-muted-foreground">
										{t("sessionSwitcher.current")}
									</span>
								) : null}
							</DropdownMenuItem>
						);
					})
				)}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
