import { formatFileSize as formatSize } from "@astravia-org/theme-ui/knowledge";
import type { StorageSettingsViewProps, StorageTabView } from "@astravia-org/theme-ui/settings";
import { useProjectActions } from "@domains/project/hooks/useProjects";
import type { StorageCandidate, StorageScan } from "@preload/api";
import { useModelOptions } from "@shared/components/ModelSelect";
import {
	activeSessionAtom,
	automationSessionLinksAtom,
	confirmDialogAtom,
	defaultConversationCwdAtom,
	openSessionFnRef,
	runningSessionPathsAtom,
} from "@shared/store/atoms";
import { forgetRemovedSessionReferencesInDirectory } from "@shared/store/session-reference-cleanup";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useAtom, useAtomValue, useSetAtom, useStore } from "jotai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { SETTINGS_SECTION } from "../registry";
import { prefillStorageCleanupChat } from "./prefillStorageCleanupChat";

const CLEAN_ACTIONS = [
	{ id: "downloads", kinds: ["npm-cache", "pip-cache"] },
	{ id: "interface", kinds: ["app-cache"] },
	{ id: "dependencies", kinds: ["dependencies"] },
	{ id: "snapshots", kinds: ["turn-snapshot"] },
] as const satisfies readonly { id: string; kinds: readonly StorageCandidate["kind"][] }[];
type CleanActionId = (typeof CLEAN_ACTIONS)[number]["id"];

const YOURS = ["conversations", "projects", "knowledge"] as const;

const relativeTimeFormatters = new Map<string, Intl.RelativeTimeFormat>();

function getRelativeTimeFormatter(language: string): Intl.RelativeTimeFormat {
	let formatter = relativeTimeFormatters.get(language);
	if (!formatter) {
		formatter = new Intl.RelativeTimeFormat(language, { numeric: "auto" });
		relativeTimeFormatters.set(language, formatter);
	}
	return formatter;
}

/** 相对时间跟随界面语言；一天以内不必精确到小时。 */
function formatLastActive(timestamp: number, formatter: Intl.RelativeTimeFormat, now: number): string {
	const days = Math.floor((now - timestamp) / 86_400_000);
	if (days < 30) return formatter.format(-Math.max(0, days), "day");
	if (days < 365) return formatter.format(-Math.floor(days / 30), "month");
	return formatter.format(-Math.floor(days / 365), "year");
}

const sumBytes = (items: readonly { bytes: number }[]) => items.reduce((sum, item) => sum + item.bytes, 0);

function manualCandidates(scan: StorageScan | null, id: CleanActionId): StorageCandidate[] {
	const kinds: readonly StorageCandidate["kind"][] = CLEAN_ACTIONS.find((action) => action.id === id)?.kinds ?? [];
	return scan?.candidates.filter((item) => item.tier === "manual" && kinds.includes(item.kind)) ?? [];
}

/** 图上只算用户能处理的部分：自己的内容和可清理的缓存，不含 Astravia 运行所需的文件。 */
function contentBytes(scan: StorageScan): number {
	const yours = scan.groups.filter((group) => (YOURS as readonly string[]).includes(group.id));
	return sumBytes(yours) + sumBytes(CLEAN_ACTIONS.flatMap(({ id }) => manualCandidates(scan, id)));
}

const readyCandidates = (scan: StorageScan | null, id: CleanActionId) =>
	manualCandidates(scan, id).filter((item) => !item.blocked);

export function useStorageSettingsModel(): StorageSettingsViewProps {
	const { t, i18n } = useTranslation("settings");
	const { t: tProject } = useTranslation("project");
	const navigate = useNavigate();
	const search = useSearch({ strict: false }) as { section?: string; h2?: string; nav?: string };
	const targetSection = search.section ?? search.h2;
	const target = `${targetSection ?? ""}:${search.nav ?? ""}`;
	const [handledTarget, setHandledTarget] = useState<string | null>(null);
	const [tab, setTab] = useState<StorageTabView>("overview");
	// 从设置搜索跳来时先切到所在标签页；渲染期间就切，外层才能找到并高亮目标分区。
	if (target !== handledTarget) {
		setHandledTarget(target);
		if (targetSection) setTab(targetSection === SETTINGS_SECTION["storage-largest"].id ? "content" : "overview");
	}
	const setConfirm = useSetAtom(confirmDialogAtom);
	const store = useStore();
	const conversationCwd = useAtomValue(defaultConversationCwdAtom);
	const runningSessions = useAtomValue(runningSessionPathsAtom);
	const automationLinks = useAtomValue(automationSessionLinksAtom);
	const [activeSession, setActiveSession] = useAtom(activeSessionAtom);
	const { deleteSession, removeProject } = useProjectActions();
	const { options: models } = useModelOptions();
	const [scan, setScan] = useState<StorageScan | null>(null);
	const [titles, setTitles] = useState<ReadonlyMap<string, string>>(new Map());
	const [scanning, setScanning] = useState(false);
	/** 占用条整条代表的体积：本次打开页面以来的最大占用，清理后才看得出空出多少。 */
	const [capacityBytes, setCapacityBytes] = useState(0);
	const [cleaning, setCleaning] = useState(false);
	const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
	const [cleanResult, setCleanResult] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);

	const rescan = useCallback(async () => {
		setScanning(true);
		try {
			const next = await window.astravia.storage.scan();
			setScan(next);
			setCapacityBytes((current) => Math.max(current, contentBytes(next)));
		} catch {
			setError(t("storage.scanFailed"));
		} finally {
			setScanning(false);
		}
	}, [t]);

	// 先显示上次结果再重新扫描，进页面不必对着空白等几秒。
	// biome-ignore lint/correctness/useExhaustiveDependencies: 只在进入页面时扫描一次，切换语言不重扫
	useEffect(() => {
		void window.astravia.storage.getLastScan().then((last) => last && setScan((current) => current ?? last));
		void rescan();
	}, []);

	useEffect(() => {
		if (!conversationCwd) return;
		let cancelled = false;
		void window.astravia.session
			.listSessions(conversationCwd)
			.then((sessions) => {
				if (!cancelled) setTitles(new Map(sessions.map((item) => [item.path, item.name || item.firstMessage])));
			})
			.catch(() => {
				// 标题只是辅助信息，取不到时显示目录名。
			});
		return () => {
			cancelled = true;
		};
	}, [conversationCwd]);

	const clean = async (ids: string[]) => {
		setCleaning(true);
		setError(null);
		setCleanResult(null);
		try {
			const result = await window.astravia.storage.clean(ids);
			const done = result.items.filter((item) => item.ok);
			const freed = formatSize(result.freedBytes);
			const skipped = result.items.length - done.length;
			setCleanResult(skipped > 0 ? t("storage.cleanedPartly", { freed, skipped }) : t("storage.cleaned", { freed }));
			// 重新扫描要几秒，先按结果把清掉的部分从图上拿走。
			const doneIds = new Set(done.map((item) => item.id));
			setScan((current) => {
				if (!current) return current;
				const removed = current.candidates.filter((item) => doneIds.has(item.id));
				return {
					...current,
					totalBytes: current.totalBytes - sumBytes(removed),
					candidates: current.candidates.filter((item) => !doneIds.has(item.id)),
				};
			});
		} catch {
			setError(t("storage.cleanFailed"));
		} finally {
			setCleaning(false);
		}
		await rescan();
	};

	/** 重新扫描要几秒，先把删掉的从图上拿走。 */
	const dropOwner = (matches: (owner: StorageScan["explorer"]["owners"][number]) => boolean) =>
		setScan((current) => {
			const removed = current?.explorer.owners.find(matches);
			if (!current || !removed) return current;
			return {
				...current,
				explorer: {
					totalBytes: current.explorer.totalBytes - removed.bytes,
					owners: current.explorer.owners.filter((owner) => owner !== removed),
				},
			};
		});

	const trashOwner = async (name: string, path: string, absolutePath: string) => {
		setError(null);
		try {
			const failure = await window.astravia.storage.trashOwner(path);
			if (failure) {
				const busy = failure === "running-session" || failure === "in-use";
				setError(t(busy ? "storage.trashBusy" : "storage.trashFailed", { name }));
				return;
			}
		} catch {
			setError(t("storage.trashFailed", { name }));
			return;
		}
		dropOwner((owner) => owner.path === path);
		forgetRemovedSessionReferencesInDirectory(store, absolutePath);
		if (activeSession && `${activeSession.cwd}/`.startsWith(`${absolutePath}/`)) setActiveSession(null);
		// 没登记在项目列表里的目录会报找不到，文件夹已经删掉，不算失败。
		await removeProject(absolutePath).catch(() => undefined);
		await rescan();
	};

	const confirmTrashOwner = (name: string, group: "conversations" | "projects", path: string, absolutePath: string) =>
		setConfirm({
			title: t("storage.trashTitle", { name }),
			message: t(`storage.trashMessage.${group}`),
			confirmLabel: t("storage.trashConfirm"),
			variant: "danger",
			onConfirm: () => void trashOwner(name, path, absolutePath),
		});

	const removeConversation = async (cwd: string, sessionPath: string) => {
		setError(null);
		try {
			await deleteSession(cwd, sessionPath);
			dropOwner((owner) => owner.sessionPath === sessionPath);
			// 会话没了，标注和正在显示的会话都不能再指向它。
			void window.astravia.conversationTags.forgetConversations([sessionPath]);
			if (activeSession?.sessionPath === sessionPath) setActiveSession(null);
		} catch {
			setError(t("storage.deleteFailed"));
		}
		await rescan();
	};

	const confirmRemoveConversation = (name: string, cwd: string, sessionPath: string) => {
		const message = tProject("sidebar.dialogs.deleteSessionMessage", { name });
		const bound = automationLinks.get(sessionPath);
		setConfirm({
			title: tProject("sidebar.dialogs.deleteSessionTitle"),
			message:
				bound?.mode === "same-session"
					? `${message}\n\n${tProject("sidebar.dialogs.deleteBoundSessionHint", { task: bound.taskName })}`
					: message,
			confirmLabel: tProject("sidebar.dialogs.deleteConfirm"),
			variant: "danger",
			onConfirm: () => void removeConversation(cwd, sessionPath),
		});
	};

	const overview = useMemo<StorageSettingsViewProps["overview"]>(() => {
		if (!scan) return null;
		const bytesOf = (id: string) => scan.groups.find((group) => group.id === id)?.bytes ?? 0;
		const cleanable = CLEAN_ACTIONS.map(({ id }) => ({
			id,
			label: t(`storage.actions.${id}.title`),
			bytes: sumBytes(manualCandidates(scan, id)),
		}));
		const yours = YOURS.map((id) => ({
			id,
			label: t(`storage.groups.${id}`),
			bytes: bytesOf(id),
			...(id === "knowledge" ? { onOpen: () => void navigate({ to: "/knowledge" }) } : {}),
		}));
		return {
			totalBytes: contentBytes(scan),
			capacityBytes: Math.max(capacityBytes, contentBytes(scan)),
			shares: [
				// 从左到右排列；可清理的放最右，清掉后从这一端退回去。
				{ kind: "yours", label: t("storage.shares.yours"), bytes: sumBytes(yours), items: yours },
				{ kind: "cleanable", label: t("storage.shares.cleanable"), bytes: sumBytes(cleanable), items: cleanable },
			],
		};
	}, [capacityBytes, navigate, scan, t]);

	const confirmActionsRef = useRef({ confirmRemoveConversation, confirmTrashOwner });
	confirmActionsRef.current = { confirmRemoveConversation, confirmTrashOwner };

	const explorer = useMemo<StorageSettingsViewProps["explorer"]>(() => {
		if (!scan) return null;
		const formatter = getRelativeTimeFormatter(i18n.language);
		const now = Date.now();
		return {
			totalBytes: scan.explorer.totalBytes,
			owners: scan.explorer.owners.map((owner) => {
				const { sessionPath } = owner;
				const absolutePath = `${scan.home}/${owner.path}`;
				const title =
					owner.title || (sessionPath && titles.get(sessionPath)) || (owner.path.split("/").at(-1) ?? owner.path);
				let onDelete: (() => void) | undefined;
				const isSessionStore =
					owner.path.startsWith("agent/sessions/") || owner.path.endsWith("/.astravia/sessions");
				if (sessionPath) {
					if (!runningSessions.has(sessionPath)) {
						onDelete = () =>
							confirmActionsRef.current.confirmRemoveConversation(title, absolutePath, sessionPath);
					}
				} else if (!owner.path.startsWith("im-gateway/") && !isSessionStore) {
					onDelete = () =>
						confirmActionsRef.current.confirmTrashOwner(title, owner.group, owner.path, absolutePath);
				}
				return {
					id: owner.path,
					title,
					kind: owner.group,
					meta: [
						t(`storage.owner.${owner.group}`),
						...(owner.lastActiveAt === null ? [] : [formatLastActive(owner.lastActiveAt, formatter, now)]),
					].join(" · "),
					bytes: owner.bytes,
					children: owner.children,
					...(sessionPath ? { onOpen: () => void openSessionFnRef.current?.(absolutePath, sessionPath) } : {}),
					...(onDelete ? { onDelete } : {}),
				};
			}),
		};
	}, [i18n.language, runningSessions, scan, t, titles]);

	const hasModel = models.length > 0;
	const reviewBytes = sumBytes(scan?.candidates.filter((item) => item.tier === "review" && !item.blocked) ?? []);
	const selectedActions = CLEAN_ACTIONS.map(({ id }) => ({ id, ready: readyCandidates(scan, id) })).filter(
		({ id, ready }) => ready.length > 0 && !excluded.has(id),
	);

	return {
		labels: {
			title: t("tabStorage"),
			description: t("storage.description"),
			total: t("storage.total"),
			scanning: t("storage.scanning"),
			rescan: t("storage.rescan"),
			cleaning: t("storage.cleaning"),
			clean: (size) => t("storage.clean", { size }),
			cleanEmpty: t("storage.confirmAction"),
			afterClean: (size) => t("storage.afterClean", { size }),
			selectHint: CLEAN_ACTIONS.some(({ id }) => readyCandidates(scan, id).length > 0)
				? t("storage.selectHint")
				: "",
			inUse: t("storage.inUse"),
			nothingToClean: t("storage.nothingToClean"),
			assistTitle: t("storage.assistTitle"),
			assistDescription: hasModel ? t("storage.assistDescription") : t("storage.assistNoModel"),
			assistAction: hasModel ? t("storage.assistAction") : t("storage.assistSetupModel"),
			open: t("storage.open"),
			reveal: t("storage.reveal"),
			delete: t("storage.delete"),
			sections: {
				overview: t("section_storage-overview"),
				clean: t("section_storage-clean"),
				largest: t("section_storage-largest"),
			},
			largestDescription: t("storage.largestDescription"),
			tabs: { overview: t("storage.tabs.overview"), content: t("storage.tabs.content") },
			view: t("storage.view"),
			all: t("storage.all"),
			rest: t("storage.rest"),
			empty: t("storage.empty"),
		},
		tab,
		onTabChange: setTab,
		overviewSection: SETTINGS_SECTION["storage-overview"],
		cleanSection: SETTINGS_SECTION["storage-clean"],
		largestSection: SETTINGS_SECTION["storage-largest"],
		overview,
		cleanActions: CLEAN_ACTIONS.map(({ id }) => {
			const candidates = manualCandidates(scan, id);
			const ready = readyCandidates(scan, id);
			const allBlocked = candidates.length > 0 && ready.length === 0;
			return {
				id,
				title: t(`storage.actions.${id}.title`),
				description: allBlocked ? t("storage.blocked") : t(`storage.actions.${id}.description`),
				bytes: sumBytes(ready),
				blocked: allBlocked,
				selected: !excluded.has(id),
			};
		}),
		assistPotential:
			hasModel && reviewBytes > 0 ? t("storage.assistPotential", { size: formatSize(reviewBytes) }) : null,
		explorer,
		scanning,
		cleaning,
		cleanResult,
		error,
		onRescan: () => {
			setError(null);
			setCleanResult(null);
			setCapacityBytes(0);
			void rescan();
		},
		onToggleClean: (id, selected) => {
			setCleanResult(null);
			setExcluded((current) => {
				const next = new Set(current);
				if (selected) next.delete(id);
				else next.add(id);
				return next;
			});
		},
		onClean: () => {
			const ids = selectedActions.flatMap(({ ready }) => ready.map((item) => item.id));
			setConfirm({
				title: t("storage.confirmTitle", {
					size: formatSize(sumBytes(selectedActions.flatMap(({ ready }) => ready))),
				}),
				message: selectedActions
					.map(({ id, ready }) =>
						t(`storage.actions.${id}.confirm`, { size: formatSize(sumBytes(ready)), count: ready.length }),
					)
					.join("\n\n"),
				confirmLabel: t("storage.confirmAction"),
				onConfirm: () => void clean(ids),
			});
		},
		onReveal: (path) => void window.astravia.shell.showItemInFolder(`${scan?.home}/${path}`),
		onAssist: () => {
			if (!hasModel) {
				void navigate({ to: "/settings/$tab", params: { tab: "models" }, search: {} });
			} else if (!conversationCwd) {
				setError(t("aiAssist.error.noWorkspace"));
			} else {
				prefillStorageCleanupChat(conversationCwd);
				void navigate({ to: "/new-session/$cwd", params: { cwd: encodeURIComponent(conversationCwd) } });
			}
		},
	};
}
