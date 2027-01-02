import { SWARM_COORDINATOR_ID, SwarmPanelView, type SwarmMemberId } from "@astravia-org/theme-ui/swarm";

import { useWindowActive } from "@shared/hooks/useWindowActive";
import { resolveLocalFilePath } from "@shared/lib/resolve-local-file-path";
import { pathBasename } from "@shared/lib/utils";
import { filePreviewAtom } from "@shared/store/atoms";
import type { SwarmSessionDocument } from "@astravia/agent-swarm";
import { activityPanelOpenAtom } from "@shared/store/activity-atoms";
import { standaloneActivityActiveAtom } from "@shared/store/standalone-activity-atoms";
import { showToast } from "@shared/store/toast-atoms";
import { useLocation, useNavigate } from "@tanstack/react-router";

import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { focusInputEditor } from "../../conversation/components/input-bar/editor/inputEditorHandle";
import { prefetchViewerPreview } from "../../conversation/services/viewer-preview-cache";
import { swarmActionErrorMessage } from "../../agent-swarm/swarm-action-error";
import { createSwarmLabels } from "../../agent-swarm/swarm-labels";
import {
	swarmEndRequestAtom,
	swarmFocusRequestAtom,
	swarmPanelModeAtom,
	swarmPickedIdAtom,
} from "../../agent-swarm/swarm-panel-state";
import { resolveSwarmWorkerRecordPath, swarmWorkerRecordTitle, useSwarmWorkerRecordOpener } from "../../agent-swarm/swarm-worker-record";
import { SwarmLandingLog } from "../../agent-swarm/SwarmLandingLog";

import { SwarmSwitcher } from "../../agent-swarm/SwarmSwitcher";
import { useSwarmViewModel, useWhileLive } from "../../agent-swarm/swarm-hooks";
import { useSwarmActivity } from "../hooks/useSwarmActivity";
import { useActivityTabActivation } from "../registry/activation-context";
import { useActivityRuntimeIds } from "../registry/context";

/** 活动面板「蜂巢」标签：概览 / 留言板 / 蜂巢图 / 落地记录，带暂停、继续、结束与更早蜂巢的切换。 */
export function SwarmActivityTabPanel(): JSX.Element | null {
	const { t } = useTranslation("agent-swarm");
	const navigate = useNavigate();
	const pathname = useLocation({ select: (location) => location.pathname });
	const openRecord = useSwarmWorkerRecordOpener();

	const runtimeIds = useActivityRuntimeIds();
	const { sessions: liveSessions, refresh } = useSwarmActivity(runtimeIds);
	const [mode, setMode] = useAtom(swarmPanelModeAtom);
	const [pickedId, setPickedId] = useAtom(swarmPickedIdAtom);
	const [focusRequest, setFocusRequest] = useAtom(swarmFocusRequestAtom);
	const setEndRequest = useSetAtom(swarmEndRequestAtom);
	const [selectedId, setSelectedId] = useState<SwarmMemberId | null>(null);
	const [busy, setBusy] = useState(false);
	const setFilePreview = useSetAtom(filePreviewAtom);
	const tabActive = useActivityTabActivation();
	const standalone = useAtomValue(standaloneActivityActiveAtom) === "swarm";
	const panelOpen = useAtomValue(activityPanelOpenAtom) || standalone;
	const windowActive = useWindowActive();
	const labels = useMemo(() => createSwarmLabels(t), [t]);
	// 面板被别的标签盖住或收起时没有东西可看：先按下不表，再显示时直接追上最新状态。
	const sessions = useWhileLive(liveSessions, tabActive && panelOpen);

	const latest = sessions[0];
	const [earlierDocs, setEarlierDocs] = useState<readonly SwarmSessionDocument[]>([]);
	const coordinatorSessionId = latest?.coordinator.sessionId;
	const latestId = latest?.id;
	const contextKey = `${coordinatorSessionId ?? ""}:${latestId ?? ""}`;
	const lastContextRef = useRef<string | null>(null);
	useEffect(() => {
		if (lastContextRef.current === contextKey) return;
		lastContextRef.current = contextKey;
		if (latestId) setPickedId(null);
	}, [contextKey, latestId, setPickedId]);
	useEffect(() => {
		if (!coordinatorSessionId || !latestId) {
			setEarlierDocs([]);
			return;
		}
		let alive = true;
		void window.astravia.agentSwarm
			.listEarlier?.(coordinatorSessionId, latestId)
			.then((docs) => {
				if (alive) setEarlierDocs(docs);
			})
			.catch(() => {
				if (alive) setEarlierDocs([]);
			});
		return () => {
			alive = false;
		};
	}, [coordinatorSessionId, latestId]);
	const earlierAll = useMemo(() => {
		const byId = new Map<string, SwarmSessionDocument>();
		for (const session of [...earlierDocs, ...sessions]) {
			if (session.id === latestId) continue;
			byId.set(session.id, session);
		}
		return [...byId.values()].sort((left, right) => left.createdAt - right.createdAt);
	}, [earlierDocs, latestId, sessions]);
	// 对话页蜂巢卡片点了某个工蜂：切到概览并选中它；数据还没到就等下一次渲染再消费。
	useEffect(() => {
		if (!focusRequest || !coordinatorSessionId || !latestId) return;
		if (focusRequest.coordinatorSessionId !== coordinatorSessionId) {
			setFocusRequest(null);
			return;
		}
		const targetId =
			focusRequest.swarmId === latestId ||
			earlierAll.some((candidate) => candidate.id === focusRequest.swarmId)
				? focusRequest.swarmId
				: null;
		if (!targetId) return;
		const nextPicked = targetId === latestId ? null : targetId;
		if (pickedId !== nextPicked) setPickedId(nextPicked);
		if (mode !== "overview") setMode("overview");
		setSelectedId(focusRequest.memberId);
		setFocusRequest(null);
	}, [
		focusRequest,
		coordinatorSessionId,
		latestId,
		earlierAll,
		pickedId,
		mode,
		setFocusRequest,
		setMode,
		setPickedId,
	]);
	const shown = pickedId ? (earlierAll.find((candidate) => candidate.id === pickedId) ?? latest) : latest;
	const model = useSwarmViewModel(shown);
	const cwd = shown?.cwd ?? "";

	// 面板打开后在后台预热各工蜂记录首屏，点「查看记录」时首帧直接有内容。
	useEffect(() => {
		if (!shown) return;
		let warmed = 0;
		for (const worker of shown.workers) {
			if (!worker.sessionPath) continue;
			void prefetchViewerPreview(worker.sessionPath);
			warmed += 1;
			if (warmed >= 6) break;
		}
	}, [shown]);
	// 在面板上打开落地文件预览，而不是切去文件标签：读完回到落地记录。
	const openFile = useCallback(
		(files: readonly string[], index: number) =>
			setFilePreview({
				items: files.map((file) => ({ name: pathBasename(file), path: resolveLocalFilePath(file, cwd) })),
				index,
			}),
		[cwd, setFilePreview],
	);

	const navigateToRecord = useCallback(
		(path: string, title: string): void => {
			openRecord(path, title);
		},
		[openRecord],
	);
	const focusOnReturnRef = useRef(false);
	// 从工蜂记录页点蜂后回来时输入框刚挂载，等路由回到当前对话后再聚焦。
	useEffect(() => {
		if (!focusOnReturnRef.current || pathname !== "/") return;
		focusOnReturnRef.current = false;
		focusInputEditor();
	}, [pathname]);
	const openCoordinator = useCallback((): void => {
		if (pathname === "/") {
			focusInputEditor();
			return;
		}
		focusOnReturnRef.current = true;
		void navigate({ to: "/" });
	}, [navigate, pathname]);
	const openWorker = useCallback(
		(id: SwarmMemberId): void => {
			if (!shown) return;
			if (id === SWARM_COORDINATOR_ID) {
				openCoordinator();
				return;
			}
			const worker = shown.workers.find((candidate) => candidate.id === id || candidate.handle === id);
			const title = swarmWorkerRecordTitle(worker, id);
			// 常见路径：工蜂会话路径已持久化，先导航再渲染，不等任何 IPC。
			if (worker?.sessionPath) {
				navigateToRecord(worker.sessionPath, title);
				return;
			}
			if (!worker) {
				setSelectedId(id);
				return;
			}
			void resolveSwarmWorkerRecordPath(shown, worker).then((path) => {
				if (path) navigateToRecord(path, title);
				else setSelectedId(id);
			});
		},
		[navigateToRecord, openCoordinator, setSelectedId, shown],
	);
	const openMember = useCallback((id: SwarmMemberId): void => openWorker(id), [openWorker]);

	if (!latest || !shown || !model) return null;

	const act = async (action: (id: string) => Promise<unknown>): Promise<void> => {
		setBusy(true);
		try {
			await action(shown.id);
		} catch (error) {
			showToast({
				variant: "error",
				title: t("errors.actionFailed"),
				message: swarmActionErrorMessage(error, t),
			});
		} finally {
			setBusy(false);
			await refresh();
		}
	};
	const readOnly = (pickedId !== null && pickedId !== latest.id) || model.ended;
	const ending = shown.status === "ending";
	const running = shown.status === "running" && !readOnly;
	const paused = shown.status === "paused" && !readOnly;
	const earlier = earlierAll.map((candidate) => ({ swarmId: candidate.id, startedAt: candidate.createdAt }));
	const landings =
		(shown.landings ?? []).length > 0 ? (
			<SwarmLandingLog
				landings={shown.landings ?? []}
				workers={shown.workers}
				onOpenFile={openFile}
				busy={busy}
				readOnly={readOnly}
				onUndo={(landingId) => void act((id) => window.astravia.agentSwarm.undoLand(id, landingId))}
				onRestore={(landingId) => void act((id) => window.astravia.agentSwarm.restoreDiscard(id, landingId))}
			/>
		) : undefined;

	return (
		<div
			className="flex min-h-0 flex-1 flex-col [&_.swarm-surface]:[--swarm-surface:var(--panel)]"
			data-swarm-panel
		>
			<SwarmPanelView
				key={shown.id}
				model={model}
				labels={labels}
				mode={mode}
				onModeChange={setMode}
				selectedId={selectedId}
				onSelectMember={setSelectedId}
				onOpenMember={openMember}
				onPauseSwarm={
					running && !ending && !busy ? () => void act((id) => window.astravia.agentSwarm.pause(id)) : undefined
				}
				onResumeSwarm={
					paused && !ending && !busy
						? () => void act((id) => window.astravia.agentSwarm.resume(id))
						: undefined
				}
				onEndSwarm={
					(running || paused) && !ending && !busy
						? () =>
							void act(async (id) => {
								// 与上游一致：先直接请求结束，没有未落地改动就立即结束；
								// 后端进入 ending（有改动待决定）时才弹出结束舞台，不再每次都先弹。
								const next = await window.astravia.agentSwarm.end(id);
								if (next?.status === "ending") {
									setEndRequest({
										coordinatorSessionId: shown.coordinator.sessionId,
										swarmId: shown.id,
									});
								}
							})
						: undefined
				}
				switcher={
					earlier.length > 0 ? (
						<SwarmSwitcher
							latestId={latest.id}
							latestStartedAt={latest.createdAt}
							earlier={earlier}
							value={pickedId === latest.id ? null : pickedId}
							onChange={setPickedId}
						/>
					) : undefined
				}
				landings={landings}
				motionPaused={!tabActive || !panelOpen || !windowActive || model.ended || model.paused || ending}
				className="h-full"
			/>
		</div>
	);
}
