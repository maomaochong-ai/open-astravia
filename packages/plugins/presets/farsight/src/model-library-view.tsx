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
			className="flex w-full items-center gap-2.5 rounded-lg bg-[var(--card)] px-3 py-2.5 text-left transition-colors hover:bg-[var(--accent)]/50"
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
	const [progress, setProgress] = useState<Record<string, ModelDownloadProgress>>({});
	const [speeds, setSpeeds] = useState<Record<string, number>>({});
	const speedSamplesRef = useRef<Record<string, DownloadSpeedSample>>({});
	const [mirrorMode, setMirrorMode] = useState<MirrorMode>(() => readMirrorMode());
	const [busyModel, setBusyModel] = useState<string | null>(null);
	const [serviceBusy, setServiceBusy] = useState<string | null>(null);
	const [hostAvailable] = useState<boolean>(() => getHostDownloads() !== null);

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
	}, [states]);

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
		if (!host || spec.bundled) return;
		setBusyModel(spec.id);
		setModelState(spec.id, "downloading");
		try {
			const started = await startModelDownload(spec, { host, mirrorMode });
			setModelIds(spec.id, started.ids);
		} catch {
			setModelState(spec.id, "failed");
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
		const ok = await probeModelService(spec);
		setHealth((prev) => ({ ...prev, [spec.id]: ok }));
	};

	const startService = async (spec: LocalModelSpec): Promise<void> => {
		setServiceBusy(spec.id);
		try {
			const runtime = getFarsightRuntime();
			if (spec.id === "qwen2.5-vl-7b") {
				const host = getHostDownloads();
				if (!host) throw new Error("download manager unavailable");
				const dir = modelDownloadDir(await host.getDefaultDir(), spec.id);
				await runtime?.qwenService?.ensure(dir);
			} else {
				await runtime?.eouService?.ensure();
			}
			await refreshHealth(spec);
		} catch (error) {
			getFarsightRuntime()?.store.pushEvent({
				type: "service",
				text: t("models.startFailed", { reason: error instanceof Error ? error.message : String(error) }),
			});
		} finally {
			setServiceBusy(null);
		}
	};

	const stopService = async (spec: LocalModelSpec): Promise<void> => {
		setServiceBusy(spec.id);
		try {
			const runtime = getFarsightRuntime();
			if (spec.id === "qwen2.5-vl-7b") await runtime?.qwenService?.stop?.();
			else await runtime?.eouService?.stop?.();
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

	return (
		<div className="flex flex-col gap-3 px-3 py-3">
			<div className="flex items-center justify-between gap-2">
				<span className="text-[11px] text-[var(--muted-foreground)]">{t("models.mirror")}</span>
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
			</div>
			<p className="text-[11px] text-[var(--muted-foreground)]">{t("models.hint")}</p>
			{!hostAvailable && (
				<p className="rounded-lg bg-[#fbbf24]/10 px-3 py-2 text-[11px] text-[#fbbf24]">
					{t("models.hostUnavailable")}
				</p>
			)}
			{[
				{ key: "voice", ids: ["streaming-asr", "sensevoice", "amphion-live", "whisper-base"] },
				{ key: "turn", ids: ["livekit-eou"] },
				{ key: "vision", ids: ["qwen2.5-vl-7b", "dexter-0.8b"] },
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
							const usesOllama = model.id === "qwen2.5-vl-7b" && !supported;
							const state = model.bundled ? "bundled" : usesOllama ? "ollama" : statusOf(states[model.id] ?? "idle");
							const downloadable = !model.bundled && !usesOllama;
							const modelProgress = progress[model.id];
							const busy = busyModel === model.id;
							const actionsDisabled = !hostAvailable || busy;
							const canManageService =
								(model.id === EOU_SERVICE_ID && state === "downloaded") ||
								(model.id === "qwen2.5-vl-7b" && (usesOllama || state === "downloaded"));
							return (
								<div key={model.id} data-model-id={model.id} className="rounded-lg bg-[var(--card)] px-3 py-2.5">
									<div className="flex items-start justify-between gap-2">
										<div className="min-w-0 flex-1">
											<div className="flex flex-wrap items-center gap-1.5">
												<span className="truncate text-[13px] font-medium">
													{model.nameKey ? t(model.nameKey) : model.name}
												</span>
												{health[model.id] && (
													<span className="rounded-full bg-[#34d399]/10 px-2 py-0.5 text-[11px] font-medium text-[#34d399]">
														{t("models.running")}
													</span>
												)}
											</div>
											<div className="mt-0.5 text-[11px] leading-relaxed text-[var(--muted-foreground)]">
												{model.roleKey ? t(model.roleKey) : model.role}
											</div>
											<div className="mt-0.5 text-[11px] text-[var(--muted-foreground)]">
												{model.format} · {formatModelSizeMb(model.expectedMb)}
												{usesOllama ? ` · ${t("models.ollamaHint")}` : !supported ? ` · ${t("models.platformOnly")}` : ""}
											</div>
										</div>
										<span className={`shrink-0 text-[11px] font-medium ${STATE_TEXT[state] ?? ""}`}>
											{usesOllama ? t("models.ollamaMode") : t(`models.state.${state}`)}
										</span>
									</div>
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
													disabled={serviceBusy === model.id}
													onClick={() => void stopService(model)}
													className={secondaryButton}
												>
													{t("models.stop")}
												</button>
											) : (
												<button
													type="button"
													disabled={serviceBusy === model.id}
													onClick={() => void startService(model)}
													className={primaryButton}
												>
													{t("models.start")}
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
