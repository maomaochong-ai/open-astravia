import {
	renamingSessionPathAtom,
	runningSessionPathsAtom,
	scheduledSessionPathsAtom,
	sessionContextMenuAtom,
	sessionDisplayLabel,
	sidebarArchivedOpenAtom,
} from "@shared/store/atoms";
import { pendingInteractionPathsAtom } from "@shared/store/pending-interactions-atoms";
import { DefaultSessionRowView } from "@astravia-org/theme-ui/project/DefaultSessionRowView";
import {
	SidebarProjectDisclosureContent,
	SidebarProjectDisclosureTrigger,
} from "@astravia-org/theme-ui/project/SidebarProjectDisclosure";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { memo, useCallback, useId, useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
	isSidebarConversationActive,
	type SidebarConversationInfo,
	sidebarConversationIdentity,
} from "../../../../services/sidebar-conversation-projection";
import type { ArchivedSidebarSessionEntry } from "./types";

const NOOP = (): void => {};

const ArchivedSessionRow = memo(function ArchivedSessionRow({
	entry,
	active,
	running,
	waiting,
	scheduled,
	label,
	iconClassName,
	trailingAvatarUrls,
	titleExtra,
	moreLabel,
	onOpenContextMenu,
	onSelect,
}: {
	entry: ArchivedSidebarSessionEntry;
	active: boolean;
	running: boolean;
	waiting: boolean;
	scheduled: boolean;
	label: string;
	iconClassName?: string;
	trailingAvatarUrls?: readonly string[];
	titleExtra?: string;
	moreLabel: string;
	onOpenContextMenu: (event: React.MouseEvent, entry: ArchivedSidebarSessionEntry) => void;
	onSelect: (entry: ArchivedSidebarSessionEntry) => void;
}): JSX.Element {
	const handleContextMenu = useCallback(
		(event: React.MouseEvent) => onOpenContextMenu(event, entry),
		[entry, onOpenContextMenu],
	);
	const handleSelect = useCallback(() => onSelect(entry), [entry, onSelect]);

	return (
		<DefaultSessionRowView
			active={active}
			contextMenuEnabled
			iconClassName={iconClassName}
			label={label}
			moreLabel={moreLabel}
			pinned={false}
			renaming={false}
			running={running}
			waiting={waiting}
			scheduled={scheduled}
			trailingAvatarUrls={trailingAvatarUrls}
			titleExtra={titleExtra}
			secondaryLabel={entry.projectLabel}
			onOpenContextMenu={handleContextMenu}
			onRename={NOOP}
			onRenameDone={NOOP}
			onSelect={handleSelect}
		/>
	);
});

interface ArchivedSessionsSectionProps {
	activeSessionPath: string;
	activeTeamSessionId: string;
	entries: readonly ArchivedSidebarSessionEntry[];
	onSelectSession: (cwd: string, session: SidebarConversationInfo) => void;
}

export function ArchivedSessionsSection({
	activeSessionPath,
	activeTeamSessionId,
	entries,
	onSelectSession,
}: ArchivedSessionsSectionProps): JSX.Element | null {
	const { t, i18n } = useTranslation("project");
	const [open, setOpen] = useAtom(sidebarArchivedOpenAtom);
	const contentId = useId();
	const setContextMenu = useSetAtom(sessionContextMenuAtom);
	const setRenamingSessionPath = useSetAtom(renamingSessionPathAtom);
	const runningSessionPaths = useAtomValue(runningSessionPathsAtom);
	const pendingInteractionPaths = useAtomValue(pendingInteractionPathsAtom);
	const scheduledSessionPaths = useAtomValue(scheduledSessionPathsAtom);
	const scheduledBasenames = useMemo(() => {
		const basenames = new Set<string>();
		for (const path of scheduledSessionPaths) basenames.add(path.slice(path.lastIndexOf("/") + 1));
		return basenames;
	}, [scheduledSessionPaths]);

	const handleSelect = useCallback(
		(entry: ArchivedSidebarSessionEntry) => {
			onSelectSession(entry.cwd, entry.session);
		},
		[onSelectSession],
	);

	const handleOpenContextMenu = useCallback(
		(event: React.MouseEvent, entry: ArchivedSidebarSessionEntry) => {
			event.preventDefault();
			setRenamingSessionPath(null);
			setContextMenu({
				x: event.clientX,
				y: event.clientY,
				session: entry.session,
				allowMutations: entry.allowMutations,
				canTag: false,
				independent: false,
			});
		},
		[setContextMenu, setRenamingSessionPath],
	);

	const moreLabel = t("actions.more");
	const items = useMemo(() => {
		void i18n.language;
		return entries.map((entry) => {
			const { session } = entry;
			const identity = sidebarConversationIdentity(session, {
				conversationLabel: session.kind === "conversation" ? sessionDisplayLabel(session) : undefined,
				untitledTeamLabel: t("sidebar.session.untitledTeam"),
			});
			return {
				entry,
				key: identity.key,
				label: identity.label,
				iconClassName: identity.iconClassName,
				trailingAvatarUrls: identity.trailingAvatarUrls,
				titleExtra: identity.titleExtra,
				active: isSidebarConversationActive(session, activeSessionPath, activeTeamSessionId),
				running: runningSessionPaths.has(session.path),
				waiting: pendingInteractionPaths.has(session.path),
				scheduled:
					session.kind === "conversation" &&
					(scheduledSessionPaths.has(session.path) ||
						scheduledBasenames.has(session.path.slice(session.path.lastIndexOf("/") + 1))),
			};
		});
	}, [
		activeSessionPath,
		activeTeamSessionId,
		entries,
		i18n.language,
		pendingInteractionPaths,
		runningSessionPaths,
		scheduledBasenames,
		scheduledSessionPaths,
		t,
	]);

	if (entries.length === 0) return null;

	return (
		<div className="mt-2 pt-1 pb-4">
			<div className="group relative z-10 flex items-center gap-1 pb-1 pr-1">
				<SidebarProjectDisclosureTrigger
					contentId={contentId}
					label={t("sidebar.archived.title")}
					open={open}
					onOpenChange={setOpen}
				/>
				<span className="ml-auto pr-1.5 text-[11px] tabular-nums text-muted-foreground">{entries.length}</span>
			</div>
			<SidebarProjectDisclosureContent id={contentId} open={open}>
				<div className="space-y-px">
					{items.map((item) => (
						<ArchivedSessionRow
							key={item.key}
							entry={item.entry}
							active={item.active}
							running={item.running}
							waiting={item.waiting}
							scheduled={item.scheduled}
							label={item.label}
							iconClassName={item.iconClassName}
							trailingAvatarUrls={item.trailingAvatarUrls}
							titleExtra={item.titleExtra}
							moreLabel={moreLabel}
							onOpenContextMenu={handleOpenContextMenu}
							onSelect={handleSelect}
						/>
					))}
				</div>
			</SidebarProjectDisclosureContent>
		</div>
	);
}
