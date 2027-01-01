import { useFarsightTranslation } from "./i18n";
import { useEffect, useRef, useState } from "react";
import type { JSX } from "react";
import {
	cancelModelDownloads,
	computeDownloadSpeed,
	type DownloadSpeedSample,
	formatDownloadSpeed,
	getHostDownloads,
	type HostDownloadItem,
	type MirrorMode,
	type ModelDownloadProgress,
	pauseModelDownloads,
	readMirrorMode,
	readModelDownloadIds,
	readModelDownloadStates,
	reconcileModelDownloads,
	removeModelDownloads,
	resumeModelDownloads,
	revealModelDownload,
	startModelDownload,
	writeMirrorMode,
	writeModelDownloadIds,
	writeModelDownloadStates,
} from "./model-downloads";
import { EOU_SERVICE_ID } from "./local-services";
import {
	formatModelSizeMb,
	isModelSupportedOnPlatform,
	LOCAL_MODEL_SPECS,
	type LocalModelSpec,
	modelDownloadDir,
	probeModelService,
} from "./model-library";
import { getFarsightRuntime } from "./runtime";

const KNOWN_STATES = new Set(["bundled", "idle", "downloading", "paused", "downloaded", "failed", "canceled"]);

const STATE_TEXT: Record<string, string> = {
	bundled: "text-[var(--muted-foreground)]",
	idle: "text-[var(--muted-foreground)]",
	downloading: "text-[#60a5fa]",
	paused: "text-[#fbbf24]",
	downloaded: "text-[#34d399]",
	failed: "text-[#f87171]",
	canceled: "text-[var(--muted-foreground)]",
	unsupported: "text-[var(--muted-foreground)]",
	ollama: "text-[#60a5fa]",
};

const MIRROR_OPTIONS: readonly { key: MirrorMode; labelKey: string }[] = [
	{ key: "auto", labelKey: "models.mirror.auto" },
	{ key: "cn", labelKey: "models.mirror.cn" },
	{ key: "direct", labelKey: "models.mirror.direct" },
];

function formatMb(bytes: number): string {
	return String(Math.round(bytes / 1048576));
}

function sameRecord<T>(a: Record<string, T>, b: Record<string, T>): boolean {
	const aKeys = Object.keys(a);
	const bKeys = Object.keys(b);
	if (aKeys.length !== bKeys.length) return false;
	return aKeys.every((key) => JSON.stringify(a[key]) === JSON.stringify(b[key]));
}

function statusOf(state: string): string {
	return KNOWN_STATES.has(state) ? state : "idle";
}

function ProgressText({
	progress,
	speed,
}: {
	progress: ModelDownloadProgress | undefined;
	speed?: number;
}): JSX.Element | null {
	if (!progress || progress.totalBytes <= 0) return null;
	const speedText = speed ? formatDownloadSpeed(speed) : "";
	return (
		<span className="text-[11px] text-[var(--muted-foreground)]">
			{formatMb(progress.receivedBytes)} / {formatMb(progress.totalBytes)} MB
			{speedText ? ` · ${speedText}` : ""}
		</span>
	);
}

/** 概览页的本地模型库第二入口，点击切到模型库视图。 */
export function ModelLibraryEntry({ onOpen }: { onOpen: () => void }): JSX.Element {
	const { t } = useFarsightTranslation();
	return (
		<button
			type="button"
			onClick={onOpen}
			className="flex w-full items-center gap-2.5 rounded-lg bg-foreground/[0.03] px-3 py-2.5 text-left transition-colors hover:bg-foreground/[0.06]"
		>
			<span className="icon-[solar--database-linear] h-4 w-4 shrink-0 text-[var(--muted-foreground)]" />
			<span className="min-w-0 flex-1">
				<span className="block text-[13px] font-medium">{t("models.entryTitle")}</span>
				<span className="block text-[11px] text-[var(--muted-foreground)]">{t("models.entryHint")}</span>
			</span>
			<span className="icon-[solar--alt-arrow-right-linear] h-4 w-4 shrink-0 text-[var(--muted-foreground)]" />
		</button>
	);
}

/** 活动面板的本地模型库：目录、运行徽标、下载状态与下载管理操作。 */
export function ModelLibraryView(): JSX.Element {
	const { t } = useFarsightTranslation();
	const [states, setStates] = useState<Record<string, string>>(() => readModelDownloadStates());
	const [health, setHealth] = useState<Record<string, boolean>>({});
	const [serviceStatus, setServiceStatus] = useState<Record<string, { phase: string; message?: string }>>({});
	const [serviceError, setServiceError] = useState<{ modelId: string; message: string } | null>(null);
	const [progress, setProgress] = useState<Record<string, ModelDownloadProgress>>({});
	const [speeds, setSpeeds] = useState<Record<string, number>>({});
	const speedSamplesRef = useRef<Record<string, DownloadSpeedSample>>({});
	const [mirrorMode, setMirrorMode] = useState<MirrorMode>(() => readMirrorMode());
	const [busyModel, setBusyModel] = useState<string | null>(null);
	const [serviceBusy, setServiceBusy] = useState<string | null>(null);
	const [downloadErrors, setDownloadErrors] = useState<Record<string, string>>({});
	const [hostAvailable] = useState<boolean>(() => getHostDownloads() !== null);
	const [refreshNonce, setRefreshNonce] = useState(0);

	// 本机模型服务运行状态每 5 秒重新探测一次，服务启停后无需重开面板。
	useEffect(() => {
		let cancelled = false;
		let inFlight = false;
		const probeHealth = async (): Promise<void> => {
			if (inFlight) return;
			inFlight = true;
			try {
				await Promise.all(
					LOCAL_MODEL_SPECS.filter((spec) => Boolean(spec.healthUrl)).map(async (spec) => {
						if (!isModelSupportedOnPlatform(spec)) return;
						const runtime = getFarsightRuntime();
						const service =
							spec.id.startsWith("qwen2.5-vl-")
								? runtime?.qwenService
								: spec.id === EOU_SERVICE_ID
									? runtime?.eouService
									: undefined;
						if (service?.status) {
							try {
								const status = await service.status();
								const ok = status.phase === "ready";
								if (!cancelled) {
									setServiceStatus((prev) => {
										const current = prev[spec.id];
										if (current?.phase === status.phase && current.message === status.message) return prev;
										return { ...prev, [spec.id]: status };
									});
									setHealth((prev) => (prev[spec.id] === ok ? prev : { ...prev, [spec.id]: ok }));
								}
								return;
							} catch {
								// 旧宿主未提供状态查询时回退到 HTTP 健康检查。
							}
						}
						const ok = await probeModelService(spec);
						if (!cancelled) {
							setHealth((prev) => (prev[spec.id] === ok ? prev : { ...prev, [spec.id]: ok }));
						}
					}),
				);
			} finally {
				inFlight = false;
			}
		};
		void probeHealth();
		const timer = window.setInterval(() => void probeHealth(), 5000);
		const onFocus = (): void => void probeHealth();
		window.addEventListener("focus", onFocus);
		return () => {
			cancelled = true;
			window.clearInterval(timer);
			window.removeEventListener("focus", onFocus);
		};
	}, []);

	// 轮询宿主下载管理器并同步设置页共享的持久化状态键。
	useEffect(() => {
		const host = getHostDownloads();
		if (!host) return;
		let cancelled = false;
		const refresh = async (): Promise<void> => {
			try {
				const items: HostDownloadItem[] = await host.list();
				if (cancelled) return;
				const storedStates = readModelDownloadStates();
				const storedIds = readModelDownloadIds();
				const reconciled = reconcileModelDownloads(storedStates, storedIds, items);
				setStates((prev) => (sameRecord(prev, reconciled.states) ? prev : reconciled.states));
				setProgress((prev) => (sameRecord(prev, reconciled.progress) ? prev : reconciled.progress));
				const now = Date.now();
				const nextSpeeds: Record<string, number> = {};
				for (const [modelId, modelProgress] of Object.entries(reconciled.progress)) {
					const bps = computeDownloadSpeed(speedSamplesRef.current[modelId], modelProgress.receivedBytes, now);
					if (bps > 0) nextSpeeds[modelId] = bps;
					speedSamplesRef.current[modelId] = { at: now, bytes: modelProgress.receivedBytes };
				}
				setSpeeds((prev) => (sameRecord(prev, nextSpeeds) ? prev : nextSpeeds));
				if (reconciled.states[EOU_SERVICE_ID] === "downloaded") {
					void getFarsightRuntime()?.eouService?.ensure().catch(() => undefined);
				}
			} catch {
				// 下载管理器暂时不可用时忽略，下一拍再试。
			}
		};
		void refresh();
		const unsubscribe = host.onEvent?.(() => void refresh());
		const active = Object.values(states).some((status) => status === "downloading" || status === "paused");
		const timer = window.setInterval(() => void refresh(), active ? 1500 : 4000);
		const onFocus = (): void => void refresh();
		window.addEventListener("focus", onFocus);
		return () => {
			cancelled = true;
			unsubscribe?.();
			window.clearInterval(timer);
			window.removeEventListener("focus", onFocus);
		};
	}, [states, refreshNonce]);

	const setModelState = (modelId: string, status: string): void => {
		const next = { ...readModelDownloadStates(), [modelId]: status };
		writeModelDownloadStates(next);
		setStates(next);
	};

	const setModelIds = (modelId: string, ids: string[] | null): void => {
		const next = { ...readModelDownloadIds() };
		if (ids === null) delete next[modelId];
		else next[modelId] = ids;
		writeModelDownloadIds(next);
	};

	const idsFor = (modelId: string): string[] => readModelDownloadIds()[modelId] ?? [];

	const downloadModel = async (spec: LocalModelSpec): Promise<void> => {
		const host = getHostDownloads();
		if (!host || spec.bundled || !isModelSupportedOnPlatform(spec)) return;
		setBusyModel(spec.id);
		setDownloadErrors((prev) => {
			const next = { ...prev };
			delete next[spec.id];
			return next;
		});
		setModelState(spec.id, "downloading");
		try {
			const started = await startModelDownload(spec, { host, mirrorMode });
			setModelIds(spec.id, started.ids);
		} catch (error) {
			setModelState(spec.id, "failed");
			setDownloadErrors((prev) => ({
				...prev,
				[spec.id]: error instanceof Error ? error.message : String(error),
			}));
		} finally {
			setBusyModel(null);
		}
	};

	const pauseModel = async (modelId: string): Promise<void> => {
		const host = getHostDownloads();
		if (!host) return;
		await pauseModelDownloads(host, idsFor(modelId));
		setModelState(modelId, "paused");
	};

	const resumeModel = async (modelId: string): Promise<void> => {
		const host = getHostDownloads();
		if (!host) return;
		await resumeModelDownloads(host, idsFor(modelId));
		setModelState(modelId, "downloading");
	};

	const cancelModel = async (modelId: string): Promise<void> => {
		const host = getHostDownloads();
		if (!host) return;
		await cancelModelDownloads(host, idsFor(modelId));
		setModelState(modelId, "canceled");
	};

	const revealModel = async (modelId: string): Promise<void> => {
		const host = getHostDownloads();
		if (!host) return;
		await revealModelDownload(host, idsFor(modelId));
	};

	const removeModel = async (modelId: string): Promise<void> => {
		const host = getHostDownloads();
		if (!host) return;
		await removeModelDownloads(host, idsFor(modelId));
		setModelIds(modelId, null);
		setModelState(modelId, "idle");
	};

	const refreshHealth = async (spec: LocalModelSpec): Promise<void> => {
		const service = serviceForSpec(spec);
		if (service?.status) {
			try {
				const status = await service.status();
				setServiceStatus((prev) => ({ ...prev, [spec.id]: status }));
				setHealth((prev) => ({ ...prev, [spec.id]: status.phase === "ready" }));
				return;
			} catch {
				// 回退到 HTTP 探测。
			}
		}
		const ok = await probeModelService(spec);
		setHealth((prev) => ({ ...prev, [spec.id]: ok }));
	};

	const serviceForSpec = (spec: LocalModelSpec) => {
		const runtime = getFarsightRuntime();
		if (spec.id.startsWith("qwen2.5-vl-")) return runtime?.qwenService;
		if (spec.id === EOU_SERVICE_ID) return runtime?.eouService;
		return undefined;
	};

	const waitForServiceSettled = async (spec: LocalModelSpec, service: ReturnType<typeof serviceForSpec>): Promise<void> => {
		if (!service?.status) return;
		for (let attempt = 0; attempt < 40; attempt += 1) {
			const status = await service.status().catch(() => null);
			if (status) {
				setServiceStatus((prev) => ({ ...prev, [spec.id]: status }));
				if (status.phase === "ready") {
					setHealth((prev) => ({ ...prev, [spec.id]: true }));
					return;
				}
				if (status.phase === "failed") {
					setHealth((prev) => ({ ...prev, [spec.id]: false }));
					throw new Error(status.message || t("models.startFailed", { reason: "unknown" }));
				}
			}
			await new Promise((resolve) => window.setTimeout(resolve, 400));
		}
		await refreshHealth(spec);
	};

	const startService = async (spec: LocalModelSpec): Promise<void> => {
		setServiceBusy(spec.id);
		setServiceError(null);
		try {
			const runtime = getFarsightRuntime();
			const service = serviceForSpec(spec);
			if (spec.id.startsWith("qwen2.5-vl-")) {
				const host = getHostDownloads();
				if (!host) throw new Error("download manager unavailable");
				const dir = modelDownloadDir(await host.getDefaultDir(), spec.id);
				await runtime?.qwenService?.ensure(dir);
			} else {
				await runtime?.eouService?.ensure();
			}
			await waitForServiceSettled(spec, service);
			await refreshHealth(spec);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			setServiceError({ modelId: spec.id, message });
			getFarsightRuntime()?.store.pushEvent({
				type: "service",
				text: t("models.startFailed", { reason: message }),
			});
		} finally {
			setServiceBusy(null);
		}
	};

	const stopService = async (spec: LocalModelSpec): Promise<void> => {
		setServiceBusy(spec.id);
		setServiceError(null);
		try {
			const service = serviceForSpec(spec);
			await service?.stop?.();
			const status = await service?.status?.().catch(() => null);
			if (status) setServiceStatus((prev) => ({ ...prev, [spec.id]: status }));
			setHealth((prev) => ({ ...prev, [spec.id]: false }));
			await refreshHealth(spec);
		} catch {
			// 停止失败保留原健康状态。
		} finally {
			setServiceBusy(null);
		}
	};

	const primaryButton = "h-6 rounded-full bg-[var(--primary)] px-2.5 text-[11px] font-medium text-[var(--primary-foreground)] disabled:opacity-40";
	const secondaryButton = "h-6 rounded-full bg-[var(--foreground)]/[0.07] px-2.5 text-[11px] disabled:opacity-40";
	const dangerButton = "h-6 rounded-full bg-[#f87171]/10 px-2.5 text-[11px] text-[#f87171] disabled:opacity-40";
	const mirrorLabel = t(MIRROR_OPTIONS.find((option) => option.key === mirrorMode)?.labelKey ?? "models.mirror.auto");
	const installedMb = LOCAL_MODEL_SPECS.filter(
		(spec) => spec.bundled || states[spec.id] === "downloaded",
	).reduce((sum, spec) => sum + spec.expectedMb, 0);

	return (
		<div className="flex flex-col gap-3 px-[18px] py-3">
			<div className="flex items-center justify-between gap-2">
				<span className="text-[11px] text-[var(--muted-foreground)]">
					<span>{t("models.mirror")}</span>
					<span> · {mirrorLabel}</span>
				</span>
				<div className="flex items-center gap-1.5">
					<div className="inline-flex items-center rounded-full bg-[var(--foreground)]/[0.06] p-0.5">
						{MIRROR_OPTIONS.map((option) => {
							const isActive = mirrorMode === option.key;
							return (
								<button
									key={option.key}
									type="button"
									aria-pressed={isActive}
									onClick={() => {
										setMirrorMode(option.key);
										writeMirrorMode(option.key);
									}}
									className={`inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-[11px] font-medium whitespace-nowrap transition-colors ${
										isActive
											? "bg-[var(--foreground)]/[0.1] text-[var(--foreground)]"
											: "text-[var(--foreground)] hover:bg-[var(--foreground)]/[0.07]"
									}`}
								>
									{t(option.labelKey)}
								</button>
							);
						})}
					</div>
					<button
						type="button"
						onClick={() => setRefreshNonce((value) => value + 1)}
						title={t("models.refresh")}
						aria-label={t("models.refresh")}
						className="inline-flex h-6 items-center gap-1 rounded-full bg-[var(--foreground)]/[0.06] px-2 text-[11px] text-[var(--foreground)] transition-colors hover:bg-[var(--foreground)]/[0.1]"
					>
						<span className="icon-[solar--refresh-linear] h-3.5 w-3.5" />
						{t("models.refresh")}
					</button>
				</div>
			</div>
			<div className="flex items-center justify-between gap-2 text-[11px] text-[var(--muted-foreground)]">
				<span>{t("models.hint")}</span>
				<span className="shrink-0 tabular-nums">
					{t("models.installedTotal", { size: formatModelSizeMb(installedMb) })}
				</span>
			</div>
			{!hostAvailable && (
				<p className="rounded-lg bg-[#fbbf24]/10 px-3 py-2 text-[11px] text-[#fbbf24]">
					{t("models.hostUnavailable")}
				</p>
			)}
			{[
				{ key: "voice", ids: ["streaming-asr", "sensevoice", "amphion-live", "whisper-base"] },
				{ key: "turn", ids: ["livekit-eou"] },
				{ key: "vision", ids: ["qwen2.5-vl-7b", "qwen2.5-vl-3b", "dexter-0.8b"] },
			].map((group) => (
				<div key={group.key} className="flex flex-col gap-1.5">
					<div className="pt-1">
						<div className="text-[12px] font-medium text-[var(--foreground)]">{t(`models.group.${group.key}`)}</div>
						<div className="mt-0.5 text-[11px] leading-relaxed text-[var(--muted-foreground)]">
							{t(`models.group.${group.key}Hint`)}
						</div>
					</div>
					{group.ids
						.map((id) => LOCAL_MODEL_SPECS.find((spec) => spec.id === id))
						.filter((spec) => Boolean(spec))
						.map((spec) => {
							const model = spec!;
							const supported = isModelSupportedOnPlatform(model);
							const state = model.bundled
								? "bundled"
								: !supported
									? "unsupported"
									: statusOf(states[model.id] ?? "idle");
							const downloadable = !model.bundled && supported;
							const downloadError = downloadErrors[model.id];
							const modelProgress = progress[model.id];
							const busy = busyModel === model.id;
							const actionsDisabled = !hostAvailable || busy;
							const servicePhase = serviceStatus[model.id]?.phase;
							const serviceStarting = servicePhase === "starting" || servicePhase === "installing";
							const startBusy = serviceBusy === model.id && !health[model.id] && !serviceStarting;
							const stopBusy = serviceBusy === model.id && (health[model.id] || servicePhase === "stopping");
							const canManageService =
								supported &&
								((model.id === EOU_SERVICE_ID || model.id.startsWith("qwen2.5-vl-")) && state === "downloaded");
							return (
								<div key={model.id} data-model-id={model.id} className="rounded-lg bg-foreground/[0.03] px-3 py-2.5">
									<div className="flex items-start justify-between gap-2">
										<div className="min-w-0 flex-1">
											<div className="flex flex-wrap items-center gap-1.5">
												<span className="truncate text-[13px] font-medium">
													{model.nameKey ? t(model.nameKey) : model.name}
												</span>
												{health[model.id] ? (
													<span className="rounded-full bg-[#34d399]/10 px-2 py-0.5 text-[11px] font-medium text-[#34d399]">
														{t("models.running")}
													</span>
												) : serviceStarting || startBusy ? (
													<span className="rounded-full bg-[#fbbf24]/10 px-2 py-0.5 text-[11px] font-medium text-[#fbbf24]">
														{t("models.starting")}
													</span>
												) : stopBusy ? (
													<span className="rounded-full bg-[#fbbf24]/10 px-2 py-0.5 text-[11px] font-medium text-[#fbbf24]">
														{t("models.stopping")}
													</span>
												) : null}
											</div>
											<div className="mt-0.5 text-[11px] leading-relaxed text-[var(--muted-foreground)]">
												{model.roleKey ? t(model.roleKey) : model.role}
											</div>
											<div className="mt-0.5 text-[11px] text-[var(--muted-foreground)]">
												{model.format} · {formatModelSizeMb(model.expectedMb)}
												{!supported ? ` · ${t(model.requirementKey ?? "models.platformOnly")}` : ""}
												{model.noteKey ? ` · ${t(model.noteKey)}` : ""}
											</div>
										</div>
										<span className={`shrink-0 text-[11px] font-medium ${STATE_TEXT[state] ?? ""}`}>
											{t(`models.state.${state}`)}
										</span>
									</div>
									{downloadError && (
										<div className="mt-1.5 rounded-md bg-[#f87171]/10 px-2 py-1 text-[11px] leading-snug break-words text-[#f87171]">
											{downloadError}
										</div>
									)}
									{(serviceError?.modelId === model.id ||
										(serviceStatus[model.id]?.phase === "failed" && serviceStatus[model.id]?.message)) && (
										<div className="mt-1.5 rounded-md bg-[#f87171]/10 px-2 py-1 text-[11px] leading-snug break-words text-[#f87171]">
											{serviceError?.modelId === model.id
												? serviceError.message
												: serviceStatus[model.id]?.message}
										</div>
									)}
									{downloadable &&
										(state === "downloading" || state === "paused") &&
										modelProgress &&
										modelProgress.totalBytes > 0 && (
											<div className="mt-2 h-1.5 overflow-hidden rounded-full bg-foreground/[0.06]">
												<div
													className="h-full rounded-full bg-[var(--primary)] transition-[width]"
													style={{
														width: `${Math.min(100, Math.max(0, (modelProgress.receivedBytes / modelProgress.totalBytes) * 100))}%`,
													}}
												/>
											</div>
										)}
									<div className="mt-2 flex flex-wrap items-center justify-end gap-1.5">
										{downloadable && (state === "downloading" || state === "paused") && (
											<ProgressText progress={modelProgress} speed={speeds[model.id]} />
										)}
										{downloadable && (state === "idle" || state === "failed" || state === "canceled") && (
											<button
												type="button"
												disabled={actionsDisabled}
												onClick={() => void downloadModel(model)}
												className={primaryButton}
											>
												{t("models.download")}
											</button>
										)}
										{downloadable && state === "downloading" && (
											<>
												<button
													type="button"
													disabled={actionsDisabled}
													onClick={() => void pauseModel(model.id)}
													className={secondaryButton}
												>
													{t("models.pause")}
												</button>
												<button
													type="button"
													disabled={actionsDisabled}
													onClick={() => void cancelModel(model.id)}
													className={secondaryButton}
												>
													{t("models.cancel")}
												</button>
											</>
										)}
										{downloadable && state === "paused" && (
											<>
												<button
													type="button"
													disabled={actionsDisabled}
													onClick={() => void resumeModel(model.id)}
													className={primaryButton}
												>
													{t("models.resume")}
												</button>
												<button
													type="button"
													disabled={actionsDisabled}
													onClick={() => void cancelModel(model.id)}
													className={secondaryButton}
												>
													{t("models.cancel")}
												</button>
											</>
										)}
										{canManageService &&
											(health[model.id] ? (
												<button
													type="button"
													disabled={serviceBusy === model.id || serviceStarting}
													onClick={() => void stopService(model)}
													className={secondaryButton}
												>
													{stopBusy ? t("models.stopping") : t("models.stop")}
												</button>
											) : (
												<button
													type="button"
													disabled={serviceBusy === model.id || serviceStarting}
													onClick={() => void startService(model)}
													className={primaryButton}
												>
													{serviceStarting || startBusy ? t("models.starting") : t("models.start")}
												</button>
											))}
										{downloadable && state === "downloaded" && (
											<>
												<button
													type="button"
													disabled={actionsDisabled}
													onClick={() => void revealModel(model.id)}
													className={secondaryButton}
												>
													{t("models.reveal")}
												</button>
												<button
													type="button"
													disabled={actionsDisabled}
													onClick={() => void removeModel(model.id)}
													className={dangerButton}
												>
													{t("models.remove")}
												</button>
											</>
										)}
									</div>
								</div>
							);
						})}
				</div>
			))}
		</div>
	);
}
