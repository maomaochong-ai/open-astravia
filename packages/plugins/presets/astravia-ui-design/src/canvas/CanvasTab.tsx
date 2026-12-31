import { useActivityTab, useTranslation } from "@astravia-org/plugin-sdk";
import { ButtonGroup, ButtonGroupItem, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@astravia-org/ui";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
	type EngineProgress,
	startDesignServer,
	stopDesignServer,
} from "../engine/engine-manager";
import { planEngineRestart } from "../engine/engine-recovery";
import { exportDesign } from "../export/export-design";
import { NotesStore } from "../notes/notes-store";
import { useNotesVisibility } from "../notes/notes-visibility";
import { getPluginCtx, notify } from "../plugin-context";
import { PluginScope } from "../plugin-portal";
import { type InteractionEntry, InteractionView } from "../interaction/InteractionView";
import { DesignSession } from "../astravia-design/design-session";
import { noteCanvasOpened } from "../astravia-design/design-target";
import { findAstraviaDesignFiles } from "../astravia-design/discover";
import { matchDesignPath, normalizeDesignPath } from "../astravia-design/path-match";
import { scaffoldDesign } from "../astravia-design/scaffold";
import { BridgeHub, type ElementQuery, type SelectedElementPayload } from "./bridge-client";
import { refreshCover } from "./cover-compose";
import {
	clearFrameActivity,
	onPendingDesignPath,
	setCanvasController,
	setPendingDesignPath,
	takePendingDesignPath,
	setCanvasVisibility,
} from "./design-runtime";
import { DesignCanvas, type FrameCapture } from "./DesignCanvas";
import { byCanvasOrder } from "./frame-order";

type Phase =
	| { kind: "idle" }
	| { kind: "preparing"; progress: EngineProgress }
	| { kind: "restarting"; attempt: number; maxAttempts: number }
	| { kind: "ready"; port: number }
	| { kind: "error"; message: string };

/** 暂时隐藏顶栏「导出分享」入口（导入/导出链路本身保留）。 */
const SHOW_EXPORT_SHARE = false;

function storageKey(cwd: string): string {
	return `astravia-ui-design:file:${cwd}`;
}

export function CanvasTab() {
	const { cwd, active, layout, setConversationDockVisible } = useActivityTab();
	// 「打开画布」turn 卡据此隐藏：画布已在用户眼前就不必再引导。
	useEffect(() => {
		setCanvasVisibility(cwd, active);
		return () => setCanvasVisibility(cwd, false);
	}, [cwd, active]);
	const { t } = useTranslation();
	const [files, setFiles] = useState<string[]>([]);
	const [selectedPath, setSelectedPath] = useState<string | null>(null);
	const [phase, setPhase] = useState<Phase>({ kind: "idle" });
	const [session, setSession] = useState<DesignSession | null>(null);
	const [notesStore, setNotesStore] = useState<NotesStore | null>(null);
	/** 画布备注气泡的显隐。开关在顶栏，自动规则（切工具/建备注/定位）只往显示推。 */
	const notesVisibility = useNotesVisibility();
	const [exporting, setExporting] = useState(false);
	const [reloadNonce, setReloadNonce] = useState(0);
	/** 当前设计在稳定窗口内的异常退出时间；切设计或手动重试会清零。 */
	const recoveryHistoryRef = useRef<readonly number[]>([]);
	const recoveryKeyRef = useRef<string | null>(null);
	/** 离屏截图可作为退出事件的后备探针，两条路径汇入同一个幂等恢复函数。 */
	const requestEngineRecoveryRef = useRef<(reason: unknown) => void>(() => undefined);
	const onEngineUnavailable = useCallback((reason: unknown): void => {
		requestEngineRecoveryRef.current(reason);
	}, []);
	const bridgeRef = useRef(new BridgeHub());
	/** 画布挂载后填入，见 DesignCanvas 的 captureRef。 */
	const captureRef = useRef<FrameCapture | null>(null);
	/**
	 * 设计 / 交互。只存在内存里，换设计回到设计模式。交互视图首次进入才挂载（要起 iframe），
	 * 之后常驻：路径、滚动位置和表单输入都留着，画布也一直挂着，切回来缩放平移选中原样。
	 */
	const [interacting, setInteracting] = useState(false);
	// 交互模式是在试用设计，悬浮的输入框会挡住页面底部；只在画布上显示。旧宿主没有这个方法。
	useLayoutEffect(() => setConversationDockVisible?.(!interacting), [interacting, setConversationDockVisible]);
	const [interactionMounted, setInteractionMounted] = useState(false);
	const enterInteraction = useCallback((): void => {
		setInteractionMounted(true);
		setInteracting(true);
	}, []);
	const exitInteraction = useCallback((): void => {
		setInteracting(false);
	}, []);
	/**
	 * 设计里有没有画框，决定「交互」能不能点。画布常在空设计刚建好时就打开，画框是之后才写进来的。
	 * 快照只取布尔值：拖动、改尺寸也会发 frames 事件，但只有「从无到有 / 从有到无」才重渲染这一层。
	 */
	const subscribeSession = useCallback(
		(onChange: () => void): (() => void) => {
			const handle = session?.on(onChange);
			return () => handle?.dispose();
		},
		[session],
	);
	const hasFrames = useSyncExternalStore(subscribeSession, () => (session?.manifest.frames.length ?? 0) > 0);
	/** 从画布某个 frame 进交互时的目标帧；走右上角开关则不动它，回到上次离开的页面。 */
	const [interactionEntry, setInteractionEntry] = useState<InteractionEntry | null>(null);
	const runInteraction = useCallback(
		(frameId: string): void => {
			setInteractionEntry({ frameId });
			enterInteraction();
		},
		[enterInteraction],
	);
	/** 同 captureRef：astravia_design_notes 的锚点保鲜入口，画布挂载后填入。 */
	const resolveNoteElementsRef = useRef<
		((frameId: string, queries: ElementQuery[]) => Promise<(SelectedElementPayload | null)[]>) | null
	>(null);

	// 换设计：交互视图连同它的 iframe 一起丢掉，回到设计模式。
	useEffect(() => {
		void session;
		setInteracting(false);
		setInteractionMounted(false);
		setInteractionEntry(null);
	}, [session]);

	const refreshFiles = useCallback(async (): Promise<string[]> => {
		if (!cwd) {
			setFiles([]);
			return [];
		}
		const ctx = getPluginCtx();
		// 设计包是目录，认的是里面的 design.json——不再需要按内容嗅探区分工作态与
		// 打包分享文件（后者是 `.astravia-design-share`，压根不会出现在这个列表里）。
		const found = await findAstraviaDesignFiles(ctx.fs, cwd);
		setFiles(found);
		return found;
	}, [cwd]);

	/** 在扫到的规范路径里选一个：待打开 → 上次记住 → 当前值 → 第一份。 */
	const resolveSelection = useCallback(
		(found: readonly string[], pending: string | null, current: string | null): string | null => {
			const remembered = cwd ? localStorage.getItem(storageKey(cwd)) : null;
			return (
				matchDesignPath(found, pending) ??
				matchDesignPath(found, remembered) ??
				matchDesignPath(found, current) ??
				found[0] ??
				null
			);
		},
		[cwd],
	);

	// Scope switch: rescan and restore the remembered selection for this cwd.
	useEffect(() => {
		let cancelled = false;
		void refreshFiles().then((found) => {
			if (cancelled) return;
			const pending = takePendingDesignPath(cwd ?? undefined);
			setSelectedPath((current) => resolveSelection(found, pending, current));
		});
		return () => {
			cancelled = true;
		};
	}, [cwd, refreshFiles, resolveSelection]);

	// 画布开着时的打开请求（astravia_design_create、画廊、文件树右键）：目标多半是刚落盘的新设计，
	// 先重扫再切，否则下拉里没有它、选中也会被当成无效路径。
	useEffect(() => {
		let disposed = false;
		const unsubscribe = onPendingDesignPath(() => {
			const pending = takePendingDesignPath(cwd ?? undefined);
			if (!pending) return;
			void refreshFiles().then((found) => {
				const matched = matchDesignPath(found, pending);
				if (!disposed && matched) setSelectedPath(matched);
			});
		});
		return () => {
			disposed = true;
			unsubscribe();
		};
	}, [cwd, refreshFiles]);

	// Open the selected design: session + engine server; teardown on switch.
	useEffect(() => {
		if (!selectedPath || !cwd) {
			setSession(null);
			setNotesStore(null);
			setPhase({ kind: "idle" });
			return;
		}
		localStorage.setItem(storageKey(cwd), selectedPath);
		// 用户眼前换成了这份：前台会话的设计工具从此操作它（见 astravia-design/design-target）。
		noteCanvasOpened(cwd, selectedPath);
		const recoveryKey = `${cwd}\0${selectedPath}`;
		if (recoveryKeyRef.current !== recoveryKey) {
			recoveryKeyRef.current = recoveryKey;
			recoveryHistoryRef.current = [];
		}
		const ctx = getPluginCtx();
		const nextSession = new DesignSession(ctx, selectedPath);
		const nextNotes = new NotesStore(ctx.fs, nextSession.dirPath);
		let cancelled = false;
		let restartTimer: number | null = null;
		let recoverCurrent: ((reason: unknown) => void) | null = null;
		setPhase({ kind: "preparing", progress: { phase: "checking" } });
		setSession(nextSession);
		setNotesStore(nextNotes);
		void nextNotes.load();
		void (async () => {
			await nextSession.open();
			const server = await startDesignServer(ctx, nextSession.dirPath, (progress) => {
				if (!cancelled) setPhase({ kind: "preparing", progress });
			});
			if (cancelled) return;
			let recoveryStarted = false;
			recoverCurrent = (reason: unknown): void => {
				if (cancelled || recoveryStarted) return;
				recoveryStarted = true;
				const decision = planEngineRestart(recoveryHistoryRef.current);
				recoveryHistoryRef.current = decision.history;
				// 先撤掉所有旧端口消费者，再等待退避：工具调用和位图队列都不该在这段
				// 时间继续碰已经确认失效的 localhost 服务。
				setCanvasController(null);
				captureRef.current = null;
				clearFrameActivity();
				if (decision.kind === "restart") {
					setPhase({ kind: "restarting", attempt: decision.attempt, maxAttempts: decision.maxAttempts });
					restartTimer = window.setTimeout(() => {
						restartTimer = null;
						if (!cancelled) setReloadNonce((value) => value + 1);
					}, decision.delayMs);
					return;
				}
				const detail = reason instanceof Error ? reason.message : String(reason);
				const message = t("engine.error.exited", { reason: detail });
				setPhase({ kind: "error", message });
				notify({ message: t("engine.status.error"), error: new Error(message) });
			};
			requestEngineRecoveryRef.current = recoverCurrent;
			void server.whenExited.then((exit) => {
				const reason =
					exit.exitCode === null
						? `signal ${exit.signal ?? "unknown"}`
						: `exit code ${exit.exitCode}`;
				recoverCurrent?.(new Error(reason));
			});
			setCanvasController({
				cwd,
				session: nextSession,
				notes: nextNotes,
				port: server.port,
				captureFrame: (frameId) => {
					const capture = captureRef.current;
					// 画布还没挂上（引擎刚就绪那一瞬），直接说清楚，别让工具卡到超时。
					if (!capture) return Promise.reject(new Error("design canvas is not rendered yet"));
					return capture(frameId);
				},
				resolveNoteElements: (frameId, queries) => {
					const resolve = resolveNoteElementsRef.current;
					if (!resolve) return Promise.reject(new Error("design canvas is not rendered yet"));
					return resolve(frameId, queries);
				},
				openDesign: (astraviaDesignPath) => setPendingDesignPath(astraviaDesignPath),
			});
			setPhase({ kind: "ready", port: server.port });
		})().catch((error: unknown) => {
			if (cancelled) return;
			setPhase({ kind: "error", message: error instanceof Error ? error.message : String(error) });
			notify({ message: t("engine.status.error"), error });
		});
		return () => {
			cancelled = true;
			if (restartTimer !== null) window.clearTimeout(restartTimer);
			if (requestEngineRecoveryRef.current === recoverCurrent) {
				requestEngineRecoveryRef.current = () => undefined;
			}
			// 离开这份设计（切设计稿、关面板、切会话）时留一张画廊封面。
			// 放在拆卸时而不是每次截图后：位图落定是高频事件，而封面只要「最后那一版」。
			// dispose 之前抄一份 frames——dispose 之后 manifest 不再更新，但读没问题；
			// 这里先取值只是为了不依赖 dispose 的内部实现。
			const framesSnapshot = [...nextSession.manifest.frames];
			refreshCover(nextSession.astraviaDesignPath, framesSnapshot);
			nextSession.dispose();
			nextNotes.dispose();
			setCanvasController(null);
			clearFrameActivity();
			void stopDesignServer(nextSession.dirPath).catch((error: unknown) => {
				console.warn("[astravia-design] 设计引擎清理失败，交由宿主生命周期兜底", error);
			});
		};
	}, [selectedPath, cwd, t, reloadNonce]);


	const createDesign = async (): Promise<void> => {
		if (!cwd) return;
		try {
			const ctx = getPluginCtx();
			const result = await scaffoldDesign(ctx.fs, cwd, "design");
			notify({ message: t("create.done", { path: result.astraviaDesignPath }), variant: "success", durationMs: 4000 });
			const found = await refreshFiles();
			const matched = matchDesignPath(found, result.astraviaDesignPath);
			if (matched) {
				setSelectedPath(matched);
			} else {
				// 扫描没来得及把刚落盘的设计列出来时也要能直接进画布，不要停回空态。
				const normalized = normalizeDesignPath(result.astraviaDesignPath);
				setFiles((previous) => (previous.includes(normalized) ? previous : [normalized, ...previous].sort()));
				setSelectedPath(normalized);
			}
		} catch (error) {
			notify({ message: t("create.failed"), error });
		}
	};

	const rescanDesigns = async (): Promise<void> => {
		const found = await refreshFiles();
		if (found.length === 0) return;
		const pending = takePendingDesignPath(cwd ?? undefined);
		setSelectedPath((current) => resolveSelection(found, pending, current));
	};

	const runExport = useCallback(async (): Promise<void> => {
		if (!session || exporting) return;
		setExporting(true);
		try {
			const path = await exportDesign(getPluginCtx(), session);
			// 用户在另存为对话框里取消：什么都没写盘，也不需要提示。
			if (path === null) return;
			notify({ message: t("canvas.export.done", { path }), variant: "success", durationMs: 6000 });
		} catch (error) {
			notify({ message: t("canvas.export.failed"), error });
		} finally {
			setExporting(false);
		}
	}, [session, exporting, t]);

	const progressText = useMemo(() => {
		if (phase.kind === "restarting") {
			return t("engine.status.restarting", { attempt: phase.attempt, max: phase.maxAttempts });
		}
		if (phase.kind !== "preparing") return "";
		switch (phase.progress.phase) {
			case "checking":
				return t("engine.status.checking");
			case "materializing":
				return t("engine.status.materializing");
			case "installing":
				return t("engine.status.installing");
			case "installing-design":
				return t("engine.status.installingDesign");
			case "starting":
				return t("engine.status.starting");
		}
	}, [phase, t]);

	const isReady = phase.kind === "ready";

	/** 设计 / 交互开关：两个模式下都在右上角，使用宿主 ButtonGroup 胶囊。 */
	const modeToggle = useMemo(
		() =>
			isReady && session ? (
				<ButtonGroup variant="glass" className="shrink-0" aria-label={t("interaction.toggle.label")}>
					{(["design", "interaction"] as const).map((entry) => {
						const selected = (entry === "interaction") === interacting;
						return (
							<ButtonGroupItem
								key={entry}
								active={selected}
								aria-pressed={selected}
								disabled={entry === "interaction" && !hasFrames}
								label={t(`interaction.toggle.${entry}`)}
								onClick={entry === "interaction" ? enterInteraction : exitInteraction}
							/>
						);
					})}
				</ButtonGroup>
			) : null,
		[isReady, session, hasFrames, interacting, enterInteraction, exitInteraction, t],
	);

	/**
	 * 画布左上角的标题区：设计切换（就是这张画布的标题，所以不套卡片底）。
	 * 定位交给画布（它要给查看模式的横幅让位），这里只管内容。
	 */
	const titleSlot = useMemo(
		() => (
			<>
				<Select value={selectedPath ?? undefined} onValueChange={setSelectedPath}>
					<SelectTrigger
						size="sm"
						title={t("canvas.picker.label")}
						aria-label={t("canvas.picker.label")}
						className="h-7 min-w-0 max-w-52 rounded-md bg-transparent px-1.5 text-sm font-medium text-foreground hover:bg-accent data-[state=open]:bg-accent"
					>
						<SelectValue placeholder={t("canvas.picker.label")} />
					</SelectTrigger>
					<SelectContent className="max-h-80" onCloseAutoFocus={(event) => event.preventDefault()}>
						<PluginScope>
							{files.map((file) => (
								<SelectItem key={file} value={file}>
									{file.split("/").pop()}
								</SelectItem>
							))}
						</PluginScope>
					</SelectContent>
				</Select>
				{SHOW_EXPORT_SHARE ? (
					<button
						type="button"
						disabled={exporting || !isReady}
						onClick={() => void runExport()}
						className="flex h-7 shrink-0 items-center rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
					>
						{exporting ? t("canvas.export.running") : t("canvas.export")}
					</button>
				) : null}
			</>
		),
		[selectedPath, files, exporting, isReady, runExport, t],
	);

	if (files.length === 0) {
		return (
			<div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
				<span className="text-sm font-medium text-foreground">
					{t("canvas.empty.title")}
				</span>
				<p className="max-w-64 text-xs text-muted-foreground">{t("canvas.empty.desc")}</p>
				{/* 空态里没有工具栏，重扫入口只能放这儿：目录里明明有设计却扫不到时
				    （v1 旧格式刚被放进来、或上一次扫描时目录还没就绪），这是用户
				    唯一能自救的按钮，否则只剩「新建」这一条会让人以为设计丢了。 */}
				<button
					type="button"
					onClick={() => void rescanDesigns()}
					className="rounded-lg px-3 py-1.5 text-xs text-muted-foreground hover:bg-accent"
				>
					{t("canvas.empty.rescan")}
				</button>
				<button
					type="button"
					onClick={() => void createDesign()}
					className="rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:opacity-90"
				>
					{t("canvas.empty.create")}
				</button>
			</div>
		);
	}

	return (
		<div className="relative flex h-full flex-col">
			<div className="relative min-h-0 flex-1">
				{/* 画布还没起来时也要能切设计：ready 之后这块由画布自己摆（它要给查看
				    模式的横幅让位），这里只补上引擎准备/失败期间的那段空窗。 */}
				{phase.kind !== "ready" ? (
					<div className="absolute left-3 top-3 z-40 flex items-center gap-1">{titleSlot}</div>
				) : null}
				{phase.kind === "preparing" || phase.kind === "restarting" ? (
					<div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
						<span className="size-5 animate-spin rounded-full border-2 border-primary border-t-transparent" />
						<p className="max-w-72 whitespace-pre-wrap text-xs text-muted-foreground">{progressText}</p>
						{phase.kind === "preparing" &&
						(phase.progress.phase === "installing" || phase.progress.phase === "installing-design") &&
						phase.progress.outputTail ? (
							<pre className="max-h-24 max-w-full overflow-hidden text-ellipsis rounded-md bg-accent p-2 text-left text-[10px] text-muted-foreground">
								{phase.progress.outputTail}
							</pre>
						) : null}
					</div>
				) : null}
				{phase.kind === "error" ? (
					<div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
						<span className="text-sm font-medium text-red-500">{t("engine.status.error")}</span>
						<pre className="max-h-40 max-w-full overflow-auto whitespace-pre-wrap rounded-md bg-accent p-2 text-left text-[10px] text-muted-foreground">
							{phase.message}
						</pre>
						<button
							type="button"
							onClick={() => {
								recoveryHistoryRef.current = [];
								setReloadNonce((value) => value + 1);
							}}
							className="rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:opacity-90"
						>
							{t("engine.status.retry")}
						</button>
					</div>
				) : null}
				{phase.kind === "ready" && session && notesStore ? (
					<>
						{/* 交互模式下画布整块隐藏（工具栏、标题、顶部渐隐、版本历史 / 导出都属于它），
						    但保持挂载：缩放、平移、选中、撤销栈切回来原样不动。 */}
						<div className="absolute inset-0" style={{ visibility: interacting ? "hidden" : "visible" }}>
							<DesignCanvas
								session={session}
								notes={notesStore}
								cwd={cwd}
								port={phase.port}
								bridge={bridgeRef.current}
								onEngineUnavailable={onEngineUnavailable}
								captureRef={captureRef}
								suspended={interacting || active === false}
								resolveNoteElementsRef={resolveNoteElementsRef}
								notesVisible={notesVisibility.visible}
								showNotes={notesVisibility.show}
								onToggleNotes={notesVisibility.toggle}
								titleSlot={titleSlot}
								modeToggle={modeToggle}
								verticalToolbar={layout === "standalone"}
								onRunInteraction={runInteraction}
							/>
						</div>
						{interactionMounted ? (
							<InteractionView
								port={phase.port}
								session={session}
								active={interacting}
								entry={interactionEntry}
								trailingSlot={modeToggle}
							/>
						) : null}
					</>
				) : null}
			</div>
		</div>
	);
}
